/**
 * A persistent cache of encrypted file chunks, shared by every Store file and
 * Search Index the app reads (a Search Index lives in Store files). With one,
 * a page reload reads chunks it already downloaded from the device instead of
 * from PrivMX Bridge.
 *
 * The cache holds ciphertext only, and the library checks every chunk it gets
 * from the cache against the file's hash: a changed entry counts as a miss and
 * is downloaded again. What the cache does reveal to anyone with access to the
 * device is which files the user read, and their sizes, also after logout. On
 * shared devices, clear it when the user logs out.
 *
 * Pass it to {@link EndpointFactory.setup} (`chunkCache`). It is called from
 * the library's worker threads through the main thread, one call per chunk the
 * in-memory cache does not hold; a rejected promise counts as a miss and never
 * fails a read.
 *
 * @type {ChunkCache}
 */
export interface ChunkCache {
    /** @returns the stored chunk, or `undefined` when it is not stored */
    get(key: string): Promise<Uint8Array | undefined>;
    /** Stores or replaces the chunk; the implementation enforces its own size limit. */
    put(key: string, data: Uint8Array): Promise<void>;
    /** Removes the chunk; no-op when it is not stored. */
    del(key: string): Promise<void>;
}

/** Options of {@link IndexedDbChunkCache}. */
export interface IndexedDbChunkCacheOptions {
    /** Name of the IndexedDB database (one object store, `chunks`). Default `"privmx-chunks"`. */
    dbName?: string;
    /** Size limit of the stored chunks in bytes; the least recently used go first. Default 256 MiB. */
    maxBytes?: number;
    /** An open database to use instead of `dbName`, as {@link IndexedDbDeviceStore} passes. */
    db?: Promise<IDBDatabase>;
}

declare global {
    interface Window {
        /** The JavaScript side of the chunk cache bridge, read by the WASM module. */
        chunkCacheBinder?: Record<number, ChunkCache>;
    }
}

interface Entry {
    data: Uint8Array;
    lastAccess: number;
}

const STORE = "chunks";

/**
 * A {@link ChunkCache} in the browser's IndexedDB, with a size limit and
 * least-recently-used eviction.
 *
 * ```ts
 * const chunkCache = new IndexedDbChunkCache();
 * await EndpointFactory.setup({ assetsBasePath: "/", chunkCache });
 * // on logout, on a shared device:
 * await chunkCache.clear();
 * ```
 */
export class IndexedDbChunkCache implements ChunkCache {
    private readonly dbName: string;
    private readonly maxBytes: number;
    private db?: Promise<IDBDatabase>;
    // ponytail: per-tab running total, recounted on open; two tabs writing at once can overshoot
    // maxBytes until one of them reopens. Keep the total in the database if that ever matters.
    private totalBytes = 0;

    constructor(options: IndexedDbChunkCacheOptions = {}) {
        this.dbName = options.dbName ?? "privmx-chunks";
        this.maxBytes = options.maxBytes ?? 256 * 1024 * 1024;
        if (options.db) {
            this.db = options.db.then(async (db) => {
                this.totalBytes = await this.count(db);
                return db;
            });
        }
    }

    async get(key: string): Promise<Uint8Array | undefined> {
        const store = (await this.open()).transaction(STORE, "readwrite").objectStore(STORE);
        const entry = await request<Entry | undefined>(store.get(key));
        if (!entry) return undefined;
        store.put({ data: entry.data, lastAccess: Date.now() }, key);
        return entry.data;
    }

    async put(key: string, data: Uint8Array): Promise<void> {
        if (data.byteLength > this.maxBytes) return;
        const tx = (await this.open()).transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const old = await request<Entry | undefined>(store.get(key));
        this.totalBytes += data.byteLength - (old?.data.byteLength ?? 0);
        store.put({ data, lastAccess: Date.now() }, key);
        if (this.totalBytes > this.maxBytes) {
            await this.evict(store, key);
        }
        await done(tx);
    }

    async del(key: string): Promise<void> {
        const tx = (await this.open()).transaction(STORE, "readwrite");
        const store = tx.objectStore(STORE);
        const old = await request<Entry | undefined>(store.get(key));
        if (old) {
            this.totalBytes -= old.data.byteLength;
            store.delete(key);
        }
        await done(tx);
    }

    /** Removes every stored chunk, for example when the user logs out of a shared device. */
    async clear(): Promise<void> {
        const tx = (await this.open()).transaction(STORE, "readwrite");
        tx.objectStore(STORE).clear();
        await done(tx);
        this.totalBytes = 0;
    }

    /** Deletes the least recently used entries, except `keep`, until the total fits. */
    private evict(store: IDBObjectStore, keep: string): Promise<void> {
        return new Promise((resolve, reject) => {
            const cursor = store.index("lastAccess").openCursor();
            cursor.onsuccess = () => {
                const c = cursor.result;
                if (!c || this.totalBytes <= this.maxBytes) return resolve();
                if (c.primaryKey !== keep) {
                    this.totalBytes -= (c.value as Entry).data.byteLength;
                    c.delete();
                }
                c.continue();
            };
            cursor.onerror = () => reject(cursor.error);
        });
    }

    private open(): Promise<IDBDatabase> {
        return (this.db ??= new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(this.dbName, 1);
            req.onupgradeneeded = () =>
                req.result.createObjectStore(STORE).createIndex("lastAccess", "lastAccess");
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        }).then(async (db) => {
            this.totalBytes = await this.count(db);
            return db;
        }));
    }

    private count(db: IDBDatabase): Promise<number> {
        return new Promise((resolve, reject) => {
            let total = 0;
            const cursor = db.transaction(STORE).objectStore(STORE).openCursor();
            cursor.onsuccess = () => {
                const c = cursor.result;
                if (!c) return resolve(total);
                total += (c.value as Entry).data.byteLength;
                c.continue();
            };
            cursor.onerror = () => reject(cursor.error);
        });
    }
}

function request<T>(req: IDBRequest): Promise<T> {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
    });
}

function done(tx: IDBTransaction): Promise<void> {
    return new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}
