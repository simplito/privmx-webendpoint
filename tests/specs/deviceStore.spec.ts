import { test } from "../fixtures";
import { expect } from "@playwright/test";
import { testData } from "../datasets/testData";
import { setupUsers } from "../test-utils";

// Own context and main user per test on a running Bridge (fixtures.ts freshContext), so tests can run in parallel.
test.use({ freshContext: true });
test.describe.configure({ mode: "parallel" });

async function openHarness(page: any, query = "") {
    await page.goto(`/tests/harness/index.html${query}`);
    await page.waitForFunction(() => (window as any).wasmReady === true, null, { timeout: 10000 });
}

test.describe("DeviceStoreTest", () => {
    test("IndexedDbDeviceStore keeps pins and chunks in one database, takes over a pin store's, and clears by kind", async ({
        page,
    }) => {
        await openHarness(page);
        const r = await page.evaluate(async () => {
            const lib = (window as any).PrivmxWebEndpoint;
            const dbName = `device-store-${crypto.randomUUID()}`;
            const bytes = (...v: number[]) => new Uint8Array(v);
            const list = async (p: Promise<Uint8Array | undefined>) => [...((await p) ?? [])];

            // A pin saved by the earlier, pins-only store.
            const old = new lib.IndexedDbPinStore(dbName);
            await old.save("group-pins/x", bytes(1), bytes());

            const device = new lib.IndexedDbDeviceStore(dbName);
            const pins = device.pins();
            const chunks = device.chunks(3000);
            await chunks.put("c", bytes(7, 7));
            const together = {
                pin: await list(pins.load("group-pins/x")),
                chunk: await list(chunks.get("c")),
            };

            // The earlier store, still open in this "tab", works after the upgrade, and so does a new one.
            const oldAgain = await list(old.load("group-pins/x"));
            const fresh = await list(new lib.IndexedDbPinStore(dbName).load("group-pins/x"));

            await device.clear(["chunks"]);
            const afterChunks = {
                pin: await list(pins.load("group-pins/x")),
                chunk: await list(chunks.get("c")),
            };
            await device.clear(["pins"]);
            const afterPins = await list(pins.load("group-pins/x"));
            return { together, oldAgain, fresh, afterChunks, afterPins };
        });

        expect(r.together).toEqual({ pin: [1], chunk: [7, 7] });
        expect(r.oldAgain).toEqual([1]);
        expect(r.fresh).toEqual([1]);
        expect(r.afterChunks).toEqual({ pin: [1], chunk: [] });
        expect(r.afterPins).toEqual([]);
    });

    test("with a device store, key continuity remembers a key across a reload, with no setPinStore call", async ({
        page,
        backend,
        cli,
    }) => {
        const dbName = `device-store-${Date.now()}`;
        await openHarness(page, `?deviceStore=${dbName}`);
        const users = await setupUsers(page, cli);
        const args = {
            bridgeUrl: backend.bridgeUrl,
            solutionId: testData.solutionId,
            contextId: testData.contextId,
            users,
        };

        // Alice reads one note of Bob's with key continuity on: Bob's key is pinned.
        const first = await page.evaluate(async ({ bridgeUrl, solutionId, contextId, users }) => {
            const lib = (window as any).PrivmxWebEndpoint;
            const { id } = lib;
            const u = (x: { id: string; pubKey: string }) => ({ userId: x.id, pubKey: x.pubKey });
            const alice = await lib.Endpoint.connect(users.u1.privKey, solutionId, bridgeUrl);
            await alice.useKeyContinuity();
            const bob = await lib.Endpoint.connect(users.u2.privKey, solutionId, bridgeUrl);
            const aliceGroups = await alice.createGroupClient(contextId);
            const subject = ["notes", id("device-store")];
            const group = await aliceGroups.create(subject, [
                { user: u(users.u1), role: "manager" },
                { user: u(users.u2), role: "user" },
            ]);
            const bobGroup = await (
                await bob.createGroupClient(contextId)
            ).open(subject, {
                createdBy: group.createdBy,
            });
            const note = await bobGroup.encrypt(["note"], new TextEncoder().encode("from bob"));
            const read = await group.decrypt(["note"], note, { expectedAuthor: users.u2.id });
            return {
                note: [...note],
                createdBy: group.createdBy,
                read: new TextDecoder().decode(read.data),
            };
        }, args);
        expect(first.read).toEqual("from bob");

        // PrivMX Bridge now lists another key for Bob, and the page reloads.
        const cryptoKeys = await page.evaluate(async () => {
            const c = await (window as any).Endpoint.createCryptoApi();
            const privKey = await c.generatePrivateKey();
            return { pubKey: await c.derivePublicKey(privKey) };
        });
        await cli.call("context/addUserToContext", {
            contextId: testData.contextId,
            userId: users.u2.id,
            userPubKey: cryptoKeys.pubKey,
        });
        await page.reload();
        await page.waitForFunction(() => (window as any).wasmReady === true, null, {
            timeout: 10000,
        });

        // A new session with no pins would take the listed key as Bob's first one and refuse his note. With the
        // pins kept on the device, Bob's earlier key is still his.
        const second = await page.evaluate(
            async ({ bridgeUrl, solutionId, contextId, users, note, createdBy }) => {
                const lib = (window as any).PrivmxWebEndpoint;
                const { id } = lib;
                const alice = await lib.Endpoint.connect(users.u1.privKey, solutionId, bridgeUrl);
                await alice.useKeyContinuity();
                const group = await (
                    await alice.createGroupClient(contextId)
                ).open(["notes", id("device-store")], {
                    createdBy,
                });
                try {
                    const read = await group.decrypt(["note"], new Uint8Array(note), {
                        expectedAuthor: users.u2.id,
                    });
                    return new TextDecoder().decode(read.data);
                } catch (e: any) {
                    return `refused: ${e?.name ?? e}`;
                }
            },
            { ...args, note: first.note, createdBy: first.createdBy },
        );
        expect(second).toEqual("from bob");
    });
});
