/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { IndexedDbChunkCache, type ChunkCache } from "./ChunkCache.js";
import { IndexedDbPinStore, type PinStore } from "./PinStore.js";

/**
 * What the library keeps on this device, by kind:
 * - `pins`: what the device verified (the last state of every Group and Space, and the keys key continuity
 *   accepted). Kept until removed on purpose: deleting it makes the next session trust first contact again.
 * - `chunks`: encrypted Store and Search Index chunks already downloaded. Ciphertext only, but it shows which
 *   files the user read; the least recently used go first.
 */
export type DeviceStoreKind = "pins" | "chunks";

/**
 * One place on the device for everything the library keeps between sessions. Pass it to
 * {@link EndpointFactory.setup} (`deviceStore`); the `cache` option of `setup` says which kinds go there.
 *
 * @type {DeviceStore}
 */
export interface DeviceStore {
    /** The pins, as a {@link PinStore}. */
    pins(): PinStore;
    /** The chunk cache, as a {@link ChunkCache} limited to `maxBytes`. */
    chunks(maxBytes?: number): ChunkCache;
    /** Removes everything of the given kinds from the device. */
    clear(kinds: DeviceStoreKind[]): Promise<void>;
}

/**
 * A {@link DeviceStore} in one IndexedDB database with an object store per kind.
 *
 * The default database is the one {@link IndexedDbPinStore} has always used, so pins saved before stay in place;
 * chunks cached by an {@link IndexedDbChunkCache} in its own database are not moved (they are downloaded again).
 *
 * ```ts
 * await Endpoint.setup({ assetsBasePath: "/privmx-assets", deviceStore: new IndexedDbDeviceStore() });
 * ```
 */
export class IndexedDbDeviceStore implements DeviceStore {
    private db?: Promise<IDBDatabase>;
    private pinStore?: IndexedDbPinStore;
    private chunkCache?: IndexedDbChunkCache;

    /** @param {string} dbName name of the IndexedDB database (object stores `pins` and `chunks`) */
    constructor(private readonly dbName = "privmx-pins") {}

    pins(): PinStore {
        return (this.pinStore ??= new IndexedDbPinStore(this.dbName, this.open()));
    }

    chunks(maxBytes?: number): ChunkCache {
        return (this.chunkCache ??= new IndexedDbChunkCache({ db: this.open(), maxBytes }));
    }

    async clear(kinds: DeviceStoreKind[]): Promise<void> {
        if (kinds.length === 0) return;
        if (kinds.includes("chunks")) {
            await (this.chunks() as IndexedDbChunkCache).clear();
        }
        if (kinds.includes("pins")) {
            const tx = (await this.open()).transaction("pins", "readwrite");
            tx.objectStore("pins").clear();
            await new Promise<void>((resolve, reject) => {
                tx.oncomplete = () => resolve();
                tx.onerror = tx.onabort = () => reject(tx.error);
            });
        }
    }

    private open(): Promise<IDBDatabase> {
        return (this.db ??= openWithStores(this.dbName));
    }
}

/** Opens `dbName` and adds whichever of `pins` and `chunks` it does not have yet (one version up). */
function openWithStores(dbName: string): Promise<IDBDatabase> {
    const missing = (db: IDBDatabase) =>
        ["pins", "chunks"].filter((name) => !db.objectStoreNames.contains(name));
    const create = (db: IDBDatabase) => {
        for (const name of missing(db)) {
            const store = db.createObjectStore(name);
            if (name === "chunks") store.createIndex("lastAccess", "lastAccess");
        }
    };
    return new Promise<IDBDatabase>((resolve, reject) => {
        const first = indexedDB.open(dbName);
        first.onupgradeneeded = () => create(first.result);
        first.onerror = () => reject(first.error);
        first.onsuccess = () => {
            const db = first.result;
            // ponytail: closes on another tab's upgrade without reopening; upgrades happen once per new kind.
            db.onversionchange = () => db.close();
            if (missing(db).length === 0) return resolve(db);
            const version = db.version + 1;
            db.close();
            const upgrade = indexedDB.open(dbName, version);
            upgrade.onupgradeneeded = () => create(upgrade.result);
            upgrade.onsuccess = () => {
                upgrade.result.onversionchange = () => upgrade.result.close();
                resolve(upgrade.result);
            };
            upgrade.onerror = () => reject(upgrade.error);
            upgrade.onblocked = () =>
                reject(
                    new Error(
                        `IndexedDB "${dbName}" is open in another tab at an older version: reload it`,
                    ),
                );
        };
    });
}
