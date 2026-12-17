/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import type { ChunkCache } from "./ChunkCache.js";
import type { DeviceStore } from "./DeviceStore.js";
import type { PinStore } from "./PinStore.js";

/**
 * Where the library keeps each kind of data between uses. `"device"` needs a `deviceStore` in
 * {@link EndpointSetupOptions}.
 *
 * The short-lived caches (the keys PrivMX Bridge lists for users, kept 30 s; the state of a Space, kept 5 s) are
 * not here on purpose: how short they live is what lets a revoked key or a removed member stop working soon.
 */
export interface CacheOptions {
    /**
     * What the device verified: Group and Space history and the keys key continuity accepted. `"device"` (the
     * default with a `deviceStore`) keeps protection after a reload; `"memory"` keeps it for the session only.
     * There is no "off": they are what catches a Bridge that serves older data or swaps a key.
     */
    pins?: "device" | "memory";
    /**
     * Encrypted Store and Search Index chunks. `"memory"` (the default) keeps them in the WASM heap, `"device"`
     * also across reloads (it shows which files the user read: clear it at logout on shared devices), `"off"`
     * keeps none.
     */
    chunks?: "device" | "memory" | "off";
    /** Size limit of the chunks kept on the device, in bytes. Default 256 MiB. */
    chunksDeviceBytes?: number;
}

/** What `setup` does with the cache options. */
export interface ResolvedCache {
    /** The pin store every new `connect` gets, if any. */
    pins?: PinStore;
    /** The persistent chunk cache, if any. */
    chunkCache?: ChunkCache;
    /** The in-memory chunk cache size, if set (0 = none). */
    memoryCacheBytes?: number;
}

/**
 * Turns the setup options into what the library installs. Throws on a combination that would not do what it says:
 * `"device"` with no `deviceStore`, or a `chunkCache` beside `cache.chunks`.
 */
export function resolveCacheOptions(options: {
    deviceStore?: DeviceStore;
    cache?: CacheOptions;
    chunkCache?: ChunkCache;
    memoryCacheBytes?: number;
}): ResolvedCache {
    const { deviceStore, cache = {}, chunkCache, memoryCacheBytes } = options;
    const pins = cache.pins ?? (deviceStore ? "device" : "memory");
    const chunks = cache.chunks ?? (chunkCache ? "device" : "memory");
    if (!deviceStore && (cache.pins === "device" || cache.chunks === "device")) {
        throw new Error('cache: "device" needs a deviceStore in setup()');
    }
    if (chunkCache && cache.chunks !== undefined) {
        throw new Error("setup(): pass either chunkCache or cache.chunks, not both");
    }
    return {
        pins: pins === "device" ? deviceStore?.pins() : undefined,
        chunkCache:
            chunks === "device"
                ? (chunkCache ?? deviceStore?.chunks(cache.chunksDeviceBytes))
                : undefined,
        memoryCacheBytes: chunks === "off" ? 0 : memoryCacheBytes,
    };
}
