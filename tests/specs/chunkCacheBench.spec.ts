import { test } from "../fixtures";
import { expect } from "@playwright/test";
import { testData } from "../datasets/testData";
import type { Endpoint } from "../../src";
import { IndexMode } from "../../src/Types";
import { setupUsers } from "../test-utils";

declare global {
    interface Window {
        Endpoint: typeof Endpoint;
        wasmReady: boolean;
        chunkCacheStats?: { gets: number; hits: number; puts: number };
    }
}

// Run on demand: CHUNK_CACHE_BENCH=1 npx playwright test tests/specs/chunkCacheBench.spec.ts
// Times reading a Store file and searching an index right after a page reload, without and with
// the IndexedDB chunk cache, and the longest main-thread stall while it runs.
test.skip(!process.env.CHUNK_CACHE_BENCH, "benchmark; set CHUNK_CACHE_BENCH=1");
test.setTimeout(30 * 60 * 1000);

const FILE_MIB = 24;
const DOCS = 400;
const RUNS = 3;

async function openHarness(page: any, query = "") {
    await page.goto(`/tests/harness/index.html${query}`);
    await page.waitForFunction(() => window.wasmReady === true, null, { timeout: 20000 });
}

test("chunk cache: file read and search after a reload", async ({ page, backend, cli }) => {
    const cacheQuery = `?chunkCache=chunk-cache-bench-${Date.now()}`;
    await openHarness(page, cacheQuery);
    const users = await setupUsers(page, cli);
    const base = { bridgeUrl: backend.bridgeUrl, solutionId: testData.solutionId, users };

    // Create the data, then read it all once, so the IndexedDB cache holds every chunk.
    const ids = await page.evaluate(
        async ({ bridgeUrl, solutionId, contextId, users, fileMiB, docs, indexMode }) => {
            const connection = await window.Endpoint.connect(
                users.u1.privKey,
                solutionId,
                bridgeUrl,
            );
            const storeApi = await window.Endpoint.createStoreApi(connection);
            const searchApi = await window.Endpoint.createSearchApi(connection);
            const me = { userId: users.u1.id, pubKey: users.u1.pubKey };
            const enc = new TextEncoder();
            const storeId = await storeApi.createStore(
                contextId,
                [me],
                [me],
                enc.encode("p"),
                enc.encode("p"),
            );
            const size = fileMiB * 1024 * 1024;
            const handle = await storeApi.createFile(
                storeId,
                enc.encode("f"),
                enc.encode("f"),
                size,
                false,
            );
            const piece = new Uint8Array(1024 * 1024);
            for (let i = 0; i < fileMiB; i++) {
                for (let j = 0; j < piece.length; j += 65536)
                    crypto.getRandomValues(piece.subarray(j, j + 65536));
                await storeApi.writeToFile(handle, piece);
            }
            const fileId = await storeApi.closeFile(handle);

            const indexId = await searchApi.createSearchIndex(
                contextId,
                [me],
                [me],
                enc.encode("p"),
                enc.encode("p"),
                indexMode.WITH_CONTENT,
            );
            const index = await searchApi.openSearchIndex(indexId);
            const words = [
                "invoice",
                "contract",
                "meeting",
                "report",
                "budget",
                "review",
                "draft",
                "client",
            ];
            for (let i = 0; i < docs; i++) {
                const text = Array.from(
                    { length: 400 },
                    (_, k) => words[(i * 7 + k * 3) % words.length] + (k % 50),
                ).join(" ");
                await searchApi.addDocument(index, `doc-${i}`, text);
            }
            await searchApi.closeSearchIndex(index);
            return { fileId, indexId, size };
        },
        {
            ...base,
            contextId: testData.contextId,
            fileMiB: FILE_MIB,
            docs: DOCS,
            indexMode: IndexMode,
        },
    );

    const measure = (query: string) =>
        openHarness(page, query).then(() =>
            page.evaluate(
                async ({ bridgeUrl, solutionId, users, fileId, indexId, size }) => {
                    let maxStall = 0;
                    let last = performance.now();
                    const probe = setInterval(() => {
                        const now = performance.now();
                        maxStall = Math.max(maxStall, now - last - 10);
                        last = now;
                    }, 10);
                    const connection = await window.Endpoint.connect(
                        users.u1.privKey,
                        solutionId,
                        bridgeUrl,
                    );
                    const storeApi = await window.Endpoint.createStoreApi(connection);
                    const searchApi = await window.Endpoint.createSearchApi(connection);

                    let t = performance.now();
                    const fh = await storeApi.openFile(fileId);
                    let read = 0;
                    while (read < size)
                        read += (await storeApi.readFromFile(fh, 1024 * 1024)).length;
                    await storeApi.closeFile(fh);
                    const fileMs = performance.now() - t;

                    t = performance.now();
                    const index = await searchApi.openSearchIndex(indexId);
                    const hits = await searchApi.searchDocuments(index, "budget*", {
                        skip: 0,
                        limit: 50,
                        sortOrder: "desc",
                    });
                    await searchApi.searchDocuments(index, "contract*", {
                        skip: 0,
                        limit: 50,
                        sortOrder: "desc",
                    });
                    await searchApi.closeSearchIndex(index);
                    const searchMs = performance.now() - t;

                    clearInterval(probe);
                    return {
                        fileMs,
                        searchMs,
                        hits: hits.readItems.length,
                        maxStall,
                        stats: window.chunkCacheStats ?? null,
                    };
                },
                { ...base, ...ids },
            ),
        );

    await measure(cacheQuery); // fill the cache with the index pages a search reads

    const results: Record<string, any[]> = { withoutCache: [], withCache: [] };
    for (let run = 0; run < RUNS; run++) {
        results.withoutCache.push(await measure(""));
        results.withCache.push(await measure(cacheQuery));
    }
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const summary = Object.fromEntries(
        Object.entries(results).map(([name, rs]) => [
            name,
            {
                fileMs: Math.round(median(rs.map((r) => r.fileMs))),
                searchMs: Math.round(median(rs.map((r) => r.searchMs))),
                maxStallMs: Math.round(Math.max(...rs.map((r) => r.maxStall))),
                cacheHits: rs[rs.length - 1].stats?.hits ?? 0,
                cacheGets: rs[rs.length - 1].stats?.gets ?? 0,
            },
        ]),
    );
    console.log(`CHUNK_CACHE_BENCH ${FILE_MIB} MiB file, ${DOCS} docs:`, JSON.stringify(summary));
    expect(results.withCache.every((r) => r.hits > 0 && (r.stats?.hits ?? 0) > 0)).toBe(true);
});
