import { Key } from "../Types.js";
import { E2eeWorker } from "./E2eeWorker.js";
import { StreamRoomId } from "./types/ApiTypes.js";
import { Logger } from "./Logger.js";

/**
 * Pushes the active media E2EE key set to the worker thread. Data channel
 * messages no longer go through this key set - they're encrypted/decrypted
 * natively by `StreamApiLow`.
 * @internal
 */
export class KeySyncManager {
    private readonly logger = new Logger();

    constructor(private readonly e2eeWorker: E2eeWorker) {}

    /**
     * Replaces the key set of `streamRoomId` on the E2EE worker, leaving the key
     * sets of the connection's other rooms alone - one connection can be joined
     * to several rooms at once. The worker call awaits a `setKeys-ack` message
     * before resolving.
     */
    async updateKeys(streamRoomId: StreamRoomId, keys: Key[]): Promise<void> {
        this.logger.debug("UPDATE KEYS", streamRoomId, keys.length);
        await this.e2eeWorker.setKeys(streamRoomId, keys);
    }
}
