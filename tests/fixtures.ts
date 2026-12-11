import { test as base, BrowserContext, Page } from "@playwright/test";
import { execSync } from "child_process";
import { MongoClient, Db } from "mongodb";
import * as path from "path";
import * as fs from "fs";
import { fileURLToPath } from "url";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomUUID } from "crypto";
import { testData } from "./datasets/testData";

// `__dirname` is not defined in ESM (the package is "type": "module").
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// COMPOSE_PROJECT_NAME / E2E_CONTAINER_PREFIX: to run beside another compose stack / e2e run.
const COMPOSE_PROJECT = process.env.COMPOSE_PROJECT_NAME || "tests";
const COMPOSE_NETWORK = `${COMPOSE_PROJECT}_default`;
export const CONTAINER_PREFIX = process.env.E2E_CONTAINER_PREFIX || "privmx_e2e_worker_";
// E2E_MONGO_PORT: for a machine where 27017 is taken by another MongoDB (publish test_mongodb there instead).
const MONGO_HOST_PORT = Number(process.env.E2E_MONGO_PORT ?? 27017);

// --- Types ---

type WorkerBackend = {
    hostPort: number;
    containerName: string;
    mongoUrl: string;
    db: Db;
    tpl: Db;
    mongoClient: MongoClient;
    dockerImage: string;
    envVars: string;
};

type BackendContext = {
    bridgeUrl: string;
    mongoConnectionString: string;
    dbName: string;
};

export type CliContext = {
    call: (method: string, params: object) => Promise<any>;
};

export type WorkerOptions = {
    dockerImage: string;
};

export type TestOptions = {
    /**
     * Run the test in a new context, with a new main user (testData.contextId/userId/userPrivKey/
     * userPubKey), on the running Bridge instead of resetting the DB + rebooting it.
     */
    freshContext: boolean;
};

// --- Helpers ---

async function loadDataset(db: Db, basePath: string, dataSetName: string) {
    const fullPath = path.join(basePath, dataSetName);
    if (!fs.existsSync(fullPath)) return;

    const files = fs.readdirSync(fullPath);
    for (const file of files) {
        if (path.extname(file) !== ".json") continue;
        const collectionName = path.basename(file, ".json");
        const filePath = path.join(fullPath, file);
        try {
            const docs = JSON.parse(fs.readFileSync(filePath, "utf8"));
            if (Array.isArray(docs) && docs.length > 0) {
                await db.collection(collectionName).insertMany(docs);
            }
        } catch (e) {
            console.error(`Failed to load ${file}:`, e);
        }
    }
}

// The old per-poll `docker inspect` swallowed its own error, so it never failed fast; HTTP alone is enough.
async function waitForServerReady(port: number, containerName: string) {
    const url = `http://localhost:${port}/privmx-configuration.json`;
    const deadline = Date.now() + 30000;

    while (Date.now() < deadline) {
        try {
            const res = await fetch(url);
            if (res.ok) return;
        } catch {}

        await new Promise((r) => setTimeout(r, 100));
    }
    printContainerLogs(containerName);
    throw new Error(`Server failed to start on port ${port} within 30s`);
}

// Copies every collection of `db` into `tpl` (the per-worker pristine snapshot).
async function snapshotDb(db: Db, tpl: Db) {
    await tpl.dropDatabase();
    for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
        const docs = await db.collection(name).find().toArray();
        if (docs.length > 0) await tpl.collection(name).insertMany(docs);
    }
}

// Resets `db` to the snapshot in place: deleteMany (not drop) keeps the indexes the Bridge's migrations built.
async function restoreDb(db: Db, tpl: Db) {
    for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
        if (name.startsWith("system.")) continue;
        await db.collection(name).deleteMany({});
        const docs = await tpl.collection(name).find().toArray();
        if (docs.length > 0) await db.collection(name).insertMany(docs);
    }
}

function printContainerLogs(containerName: string) {
    try {
        console.log(`\n--- LOGS FOR ${containerName} ---`);
        const logs = execSync(`docker logs --tail 20 ${containerName}`).toString();
        console.log(logs);
        console.log(`--- END LOGS ---\n`);
    } catch (e) {}
}

async function applyCorsProtection(target: Page | BrowserContext) {
    await target.route("**/*", async (route) => {
        try {
            const request = route.request();
            const requestOrigin =
                (await request.headerValue("origin").catch(() => null)) || `http://localhost:${process.env.E2E_WEB_PORT || 8080}`;

            const corsHeaders = {
                "Cross-Origin-Opener-Policy": "same-origin",
                "Cross-Origin-Embedder-Policy": "require-corp",
                "Access-Control-Allow-Origin": requestOrigin,
                "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, HEAD, PATCH",
                "Access-Control-Allow-Headers": "*",
                "Access-Control-Allow-Credentials": "true",
            };

            if (request.method() === "OPTIONS") {
                await route.fulfill({ status: 200, headers: corsHeaders });
                return;
            }

            const response = await route.fetch();
            await route.fulfill({
                response,
                headers: { ...response.headers(), ...corsHeaders },
            });
        } catch (e: any) {
            if (e.message.includes("Target page, context or browser has been closed")) {
                return;
            }
            try {
                await route.continue();
            } catch (ignore) {}
        }
    });
}

// Bridge management API over HTTP (what pmxbridge_cli does, without a `docker exec` per call).
async function bridgeApi(bridgeUrl: string, method: string, params: object) {
    const auth = Buffer.from(`${testData.apiKeyId}:${testData.apiKeySecret}`).toString("base64");
    const res = await fetch(`${bridgeUrl}/api`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${auth}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const response = await res.json();
    if (response.error) throw new Error(`CLI Error: ${response.error.message}`);
    return response.result;
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58check(bytes: Uint8Array) {
    const data = new Uint8Array([...bytes, ...sha256(sha256(bytes)).slice(0, 4)]);
    let n = BigInt("0x" + Buffer.from(data).toString("hex"));
    let s = "";
    while (n > 0n) {
        s = B58[Number(n % 58n)] + s;
        n /= 58n;
    }
    for (const b of data) {
        if (b !== 0) break;
        s = "1" + s;
    }
    return s;
}

/** A new secp256k1 user in the Endpoint's formats: WIF private key, base58check compressed public key. */
function newUser() {
    const sk = secp256k1.utils.randomSecretKey();
    return {
        userId: `user-${randomUUID()}`,
        userPrivKey: base58check(new Uint8Array([0x80, ...sk, 0x01])),
        userPubKey: base58check(secp256k1.getPublicKey(sk, true)),
    };
}

// The dataset's context + user ("janek"), restored after every freshContext test.
const DATASET_IDENTITY = {
    contextId: testData.contextId,
    userId: testData.userId,
    userPrivKey: testData.userPrivKey,
    userPubKey: testData.userPubKey,
};

// --- Fixtures ---

export const test = base.extend<
    {
        backend: BackendContext;
        cli: CliContext;
        page: Page;
        createContextPage: () => Promise<Page>;
    } & TestOptions,
    { workerBackend: WorkerBackend } & WorkerOptions
>({
    dockerImage: ["hub.simplito.com/privmx/privmx-bridge:dev", { option: true, scope: "worker" }],

    workerBackend: [
        async ({ dockerImage }, use, workerInfo) => {
            const id = workerInfo.workerIndex;
            // E2E_PORT_BASE: for a machine where 3001.. is taken by something else.
            const hostPort = Number(process.env.E2E_PORT_BASE ?? 3001) + id;
            const containerName = `${CONTAINER_PREFIX}${id}`;
            const dbName = `privmx_e2e_db_${id}`;

            const internalMongoUrl = `mongodb://test_mongodb:27017/${dbName}`;
            const localMongoUrl = `mongodb://localhost:${MONGO_HOST_PORT}/${dbName}?directConnection=true`;

            const envVars = [
                `PRIVMX_PORT=3000`,
                `PRIVMX_MONGO_URL=${internalMongoUrl}`,
                `PRIVMX_WORKERS=1`,
                `PMX_MIGRATION=Migration067AddNotificationCollection`,
                `PMX_STREAM_ENABLED=true`,
                `PRIVMX_HOSTNAME=0.0.0.0`,
                // Internal Domains (must match service names in docker-compose)
                `PMX_MEDIA_SERVER_ALLOW_SELF_SIGNED_CERTS=true`,
                `PMX_STREAMS_MEDIA_SERVER=janus`,
                `PMX_STREAMS_TURN_SERVER=turn:127.0.0.1:3478`,
                `PMX_STREAMS_TURN_SERVER_SECRET=my-secret-key`,
            ]
                .map((e) => `-e ${e}`)
                .join(" ");

            const client = new MongoClient(localMongoUrl);
            await client.connect();
            const db = client.db(dbName);
            const tpl = client.db(`${dbName}_tpl`);
            await db.dropDatabase();

            try {
                execSync(`docker rm -f ${containerName}`, { stdio: "pipe" });
            } catch (e) {
                console.error("docker rm failed");
                console.error("status:", e.status);
                console.error("stdout:", e.stdout?.toString());
                console.error("stderr:", e.stderr?.toString());
            }
            try {
                execSync(
                    `docker run -d --name ${containerName} -p ${hostPort}:3000 \
                    --network ${COMPOSE_NETWORK} \
                    --label com.docker.compose.project=${COMPOSE_PROJECT} \
                    --label com.docker.compose.service=e2e_worker \
                    --label com.docker.compose.oneoff=False \
                    ${envVars} \
                    --add-host=host.docker.internal:host-gateway \
                    ${dockerImage}`,
                    { stdio: "pipe" },
                );
            } catch (e) {
                console.error("docker run failed");
                console.error("status:", e.status);
                console.error("stdout:", e.stdout?.toString());
                console.error("stderr:", e.stderr?.toString());
                throw e;
            }

            try {
                // Boot once on the empty DB (migrations), seed the dataset with the Bridge
                // stopped, boot again, then snapshot: every test starts from this state.
                await waitForServerReady(hostPort, containerName);
                execSync(`docker stop ${containerName}`, { stdio: "ignore" });
                await loadDataset(db, path.resolve(__dirname, "./datasets"), "defaultDataset");
                execSync(`docker start ${containerName}`, { stdio: "ignore" });
                await waitForServerReady(hostPort, containerName);
                await snapshotDb(db, tpl);

                await use({
                    hostPort,
                    containerName,
                    mongoUrl: internalMongoUrl,
                    db,
                    tpl,
                    mongoClient: client,
                    dockerImage,
                    envVars,
                });
            } finally {
                await db.dropDatabase().catch(() => {});
                await tpl.dropDatabase().catch(() => {});
                await client.close().catch(() => {});
                try {
                    execSync(`docker rm -f ${containerName}`, { stdio: "ignore" });
                } catch {}
            }
        },
        { scope: "worker" },
    ],

    freshContext: [false, { option: true }],

    backend: async ({ workerBackend, freshContext }, use) => {
        const { db, tpl, containerName, hostPort } = workerBackend;
        const bridgeUrl = `http://localhost:${hostPort}`;
        const localMongoUrl = `mongodb://localhost:${MONGO_HOST_PORT}/${db.databaseName}?directConnection=true`;

        if (freshContext) {
            // Isolation by a new context and a new main user per test: the Bridge keeps running,
            // no DB reset. The user stands in for the dataset's "janek".
            const user = newUser();
            const { contextId } = await bridgeApi(bridgeUrl, "context/createContext", {
                solution: testData.solutionId,
                name: "e2e",
                description: "",
                scope: "private",
            });
            await bridgeApi(bridgeUrl, "context/addUserToContext", {
                contextId,
                userId: user.userId,
                userPubKey: user.userPubKey,
            });
            // ponytail: specs read testData.* directly; safe because a worker runs one test at
            // a time. Pass the identity through the fixture if that ever changes.
            Object.assign(testData, { contextId, ...user });
        } else {
            // Specs that depend on the dataset's fixed contexts: reset the DB and reboot the Bridge.
            execSync(`docker stop ${containerName}`, { stdio: "ignore" });
            await restoreDb(db, tpl);
            execSync(`docker start ${containerName}`, { stdio: "ignore" });
            await waitForServerReady(hostPort, containerName);
        }

        try {
            await use({ bridgeUrl, mongoConnectionString: localMongoUrl, dbName: db.databaseName });
        } finally {
            Object.assign(testData, DATASET_IDENTITY);
        }
    },

    cli: async ({ backend }, use) => {
        await use({ call: (method, params) => bridgeApi(backend.bridgeUrl, method, params) });
    },

    page: async ({ page }, use) => {
        await applyCorsProtection(page);
        await use(page);
    },

    createContextPage: async ({ browser }, use) => {
        // Closed after the test so their live Bridge connections do not leak into the next one.
        const contexts: BrowserContext[] = [];
        await use(async () => {
            const context = await browser.newContext();
            contexts.push(context);
            await applyCorsProtection(context);
            return await context.newPage();
        });
        await Promise.all(contexts.map((c) => c.close().catch(() => {})));
    },
});
