/**
 * What `setup()` installs for each combination of `deviceStore`, `cache`, `chunkCache` and `memoryCacheBytes`.
 */
import { resolveCacheOptions } from "../cacheOptions.js";
import type { ChunkCache } from "../ChunkCache.js";
import type { DeviceStore } from "../DeviceStore.js";
import type { PinStore } from "../PinStore.js";

const pinStore = { load: vi.fn(), save: vi.fn() } as unknown as PinStore;
const deviceChunks = { get: vi.fn(), put: vi.fn(), del: vi.fn() } as unknown as ChunkCache;
const ownChunks = { get: vi.fn(), put: vi.fn(), del: vi.fn() } as unknown as ChunkCache;

function device(): DeviceStore & { chunks: ReturnType<typeof vi.fn> } {
    return {
        pins: () => pinStore,
        chunks: vi.fn(() => deviceChunks),
        clear: vi.fn(),
    };
}

describe("resolveCacheOptions", () => {
    test("with no options everything stays in memory", () => {
        expect(resolveCacheOptions({})).toEqual({
            pins: undefined,
            chunkCache: undefined,
            memoryCacheBytes: undefined,
        });
    });

    test("a device store keeps the pins on the device by default, and the chunks in memory", () => {
        const store = device();
        const resolved = resolveCacheOptions({ deviceStore: store });
        expect(resolved.pins).toBe(pinStore);
        expect(resolved.chunkCache).toBeUndefined();
        expect(store.chunks).not.toHaveBeenCalled();
    });

    test("chunks on the device come from the device store, with its size limit", () => {
        const store = device();
        const resolved = resolveCacheOptions({
            deviceStore: store,
            cache: { chunks: "device", chunksDeviceBytes: 1024 },
        });
        expect(resolved.chunkCache).toBe(deviceChunks);
        expect(store.chunks).toHaveBeenCalledWith(1024);
    });

    test("pins can be kept for the session only", () => {
        expect(
            resolveCacheOptions({ deviceStore: device(), cache: { pins: "memory" } }).pins,
        ).toBeUndefined();
    });

    test('"off" turns the in-memory chunk cache off too', () => {
        const resolved = resolveCacheOptions({
            cache: { chunks: "off" },
            memoryCacheBytes: 1 << 20,
        });
        expect(resolved.chunkCache).toBeUndefined();
        expect(resolved.memoryCacheBytes).toBe(0);
    });

    test("the earlier chunkCache option still works, alone", () => {
        const resolved = resolveCacheOptions({ chunkCache: ownChunks, memoryCacheBytes: 0 });
        expect(resolved.chunkCache).toBe(ownChunks);
        expect(resolved.memoryCacheBytes).toBe(0);
    });

    test('"device" with no device store is refused, so nothing silently stays in memory', () => {
        expect(() => resolveCacheOptions({ cache: { pins: "device" } })).toThrow(/deviceStore/);
        expect(() => resolveCacheOptions({ cache: { chunks: "device" } })).toThrow(/deviceStore/);
    });

    test("chunkCache beside cache.chunks is refused", () => {
        expect(() =>
            resolveCacheOptions({
                deviceStore: device(),
                chunkCache: ownChunks,
                cache: { chunks: "memory" },
            }),
        ).toThrow(/either/);
    });
});
