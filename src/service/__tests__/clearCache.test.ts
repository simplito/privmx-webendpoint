/**
 * Endpoint.clearCache removes what the library keeps on the device, or says why it cannot.
 */
import { EndpointFactory } from "../EndpointFactory.js";

const factory = EndpointFactory as unknown as Record<string, unknown>;

function installed(state: { deviceStore?: unknown; persistentChunks?: unknown }) {
    factory.setupPromise = Promise.resolve();
    factory.deviceStore = state.deviceStore;
    factory.persistentChunks = state.persistentChunks;
}

afterEach(() => installed({}));

describe("EndpointFactory.clearCache", () => {
    test("clears the chunks of the device store, and the pins only when named", async () => {
        const store = { pins: vi.fn(), chunks: vi.fn(() => undefined), clear: vi.fn() };
        installed({ deviceStore: store });
        await EndpointFactory.clearCache();
        await EndpointFactory.clearCache(["chunks", "pins"]);
        expect(store.clear.mock.calls).toEqual([[["chunks"]], [["chunks", "pins"]]]);
    });

    test("clears a chunkCache given on its own, too", async () => {
        const chunks = { get: vi.fn(), put: vi.fn(), del: vi.fn(), clear: vi.fn() };
        installed({ persistentChunks: chunks });
        await EndpointFactory.clearCache();
        expect(chunks.clear).toHaveBeenCalledOnce();
    });

    test("says so when it cannot remove what was asked", async () => {
        installed({ persistentChunks: { get: vi.fn(), put: vi.fn(), del: vi.fn() } });
        await expect(EndpointFactory.clearCache()).rejects.toThrow(/clear\(\)/);
        installed({});
        await expect(EndpointFactory.clearCache(["pins"])).rejects.toThrow(/deviceStore/);
    });
});
