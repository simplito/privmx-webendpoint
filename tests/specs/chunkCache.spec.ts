import { test } from "../fixtures";
import { expect } from "@playwright/test";
import { testData } from "../datasets/testData";
import type { Endpoint, IndexedDbChunkCache } from "../../src";
import { setupUsers } from "../test-utils";

// Own context and main user per test on a running Bridge (fixtures.ts freshContext), so tests can run in parallel.
test.use({ freshContext: true });
test.describe.configure({ mode: "parallel" });

declare global {
    interface Window {
        Endpoint: typeof Endpoint;
        PrivmxWebEndpoint: { IndexedDbChunkCache: typeof IndexedDbChunkCache };
        wasmReady: boolean;
        chunkCacheStats?: { gets: number; hits: number; puts: number };
    }
}

async function openHarness(page: any, query = "") {
    await page.goto(`/tests/harness/index.html${query}`);
    await page.waitForFunction(() => window.wasmReady === true, null, { timeout: 10000 });
}

test.describe("ChunkCacheTest", () => {
    test("IndexedDbChunkCache keeps within its limit, evicts the least recently used, and clears", async ({
        page,
    }) => {
        await openHarness(page);
        const result = await page.evaluate(async () => {
            const { IndexedDbChunkCache } = window.PrivmxWebEndpoint;
            const dbName = `chunk-cache-unit-${crypto.randomUUID()}`;
            const bytes = (n: number, fill: number) => new Uint8Array(n).fill(fill);
            const cache = new IndexedDbChunkCache({ dbName, maxBytes: 3000 });

            await cache.put("a", bytes(1000, 1));
            await cache.put("b", bytes(1000, 2));
            await cache.put("c", bytes(1000, 3));
            await new Promise((r) => setTimeout(r, 5));
            await cache.get("a"); // a is now newer than b
            await new Promise((r) => setTimeout(r, 5));
            await cache.put("d", bytes(1000, 4)); // over the limit: b goes

            const afterEvict = {
                a: (await cache.get("a"))?.[0],
                b: (await cache.get("b"))?.[0],
                c: (await cache.get("c"))?.[0],
                d: (await cache.get("d"))?.[0],
            };
            await cache.put("big", bytes(4000, 9)); // larger than the whole cache: not stored
            const big = await cache.get("big");

            // A second instance on the same database counts what is stored and keeps the limit.
            const reopened = new IndexedDbChunkCache({ dbName, maxBytes: 3000 });
            await reopened.put("e", bytes(1000, 5));
            const kept = [];
            for (const key of ["a", "c", "d", "e"]) if (await reopened.get(key)) kept.push(key);

            await reopened.del("e");
            const deleted = await reopened.get("e");
            await reopened.clear();
            const cleared = await reopened.get("a");
            return {
                afterEvict,
                big: big === undefined,
                kept,
                deleted: deleted === undefined,
                cleared: cleared === undefined,
            };
        });

        expect(result.afterEvict).toEqual({ a: 1, b: undefined, c: 3, d: 4 });
        expect(result.big).toBe(true);
        expect(result.kept.length).toBe(3);
        expect(result.kept).toContain("e");
        expect(result.deleted).toBe(true);
        expect(result.cleared).toBe(true);
    });

    test("a file read after a page reload comes from the chunk cache", async ({
        page,
        backend,
        cli,
    }) => {
        const query = `?chunkCache=chunk-cache-e2e-${Date.now()}`;
        await openHarness(page, query);
        const users = await setupUsers(page, cli);
        const args = {
            bridgeUrl: backend.bridgeUrl,
            solutionId: testData.solutionId,
            contextId: testData.contextId,
            users,
        };

        // Three chunks of the core's 128 KiB, with random content.
        const written = await page.evaluate(async ({ bridgeUrl, solutionId, contextId, users }) => {
            const connection = await window.Endpoint.connect(
                users.u1.privKey,
                solutionId,
                bridgeUrl,
            );
            const storeApi = await window.Endpoint.createStoreApi(connection);
            const me = { userId: users.u1.id, pubKey: users.u1.pubKey };
            const enc = new TextEncoder();
            const storeId = await storeApi.createStore(
                contextId,
                [me],
                [me],
                enc.encode("p"),
                enc.encode("p"),
            );
            const data = new Uint8Array(3 * 128 * 1024);
            for (let i = 0; i < data.length; i += 65536)
                crypto.getRandomValues(data.subarray(i, i + 65536));
            const handle = await storeApi.createFile(
                storeId,
                enc.encode("f"),
                enc.encode("f"),
                data.length,
                false,
            );
            await storeApi.writeToFile(handle, data);
            const fileId = await storeApi.closeFile(handle);
            const read = await storeApi.openFile(fileId);
            const back = await storeApi.readFromFile(read, data.length);
            await storeApi.closeFile(read);
            const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
            return {
                fileId,
                digest: Array.from(digest),
                same: back.length === data.length && back.every((b, i) => b === data[i]),
            };
        }, args);
        expect(written.same).toBe(true);
        const putsBeforeReload = await page.evaluate(() => window.chunkCacheStats!.puts);
        expect(putsBeforeReload).toBeGreaterThan(0);

        // A reload empties the in-memory cache; only the IndexedDB cache survives.
        await openHarness(page, query);
        const afterReload = await page.evaluate(
            async ({ bridgeUrl, solutionId, users, fileId }) => {
                const connection = await window.Endpoint.connect(
                    users.u1.privKey,
                    solutionId,
                    bridgeUrl,
                );
                const storeApi = await window.Endpoint.createStoreApi(connection);
                const read = await storeApi.openFile(fileId);
                const data = await storeApi.readFromFile(read, 3 * 128 * 1024);
                await storeApi.closeFile(read);
                const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
                return { digest: Array.from(digest), stats: window.chunkCacheStats! };
            },
            { ...args, fileId: written.fileId },
        );

        expect(afterReload.digest).toEqual(written.digest);
        expect(afterReload.stats.hits).toBeGreaterThan(0);
    });
});
