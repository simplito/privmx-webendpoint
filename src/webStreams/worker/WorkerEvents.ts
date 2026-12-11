import { Key } from "../../Types.js";

// ---- Inbound messages (main thread → worker) ----

/**
 * Worker message: install an encrypting transform on an outbound encoded
 * stream pair.
 *
 * `streamRoomId` selects the key store the transform encrypts with - one
 * connection can be joined to several rooms at once, each with its own keys.
 * @internal
 */
export interface EncodeEvent {
    operation: "encode";
    streamRoomId: string;
    kind?: "audio" | "video";
    readableStream: ReadableStream<unknown>;
    writableStream: WritableStream<unknown>;
}

/**
 * Worker message: install a decrypting transform on an inbound encoded stream
 * pair. `streamRoomId` selects the key store, as for {@link EncodeEvent}.
 * @internal
 */
export interface DecodeEvent {
    operation: "decode";
    streamRoomId: string;
    kind?: "audio" | "video";
    id: string;
    readableStream: ReadableStream<unknown>;
    writableStream: WritableStream<unknown>;
}

/**
 * Worker message: replace the worker-side key set of a single stream room.
 * Key sets of the connection's other rooms are untouched.
 * @internal
 */
export interface SetKeysEvent {
    operation: "setKeys";
    streamRoomId: string;
    keys: Key[];
}

/**
 * Worker message: cancel the decode pipeline for a track.
 * @internal
 */
export interface StopEvent {
    operation: "stop";
    id: string;
}

/**
 * Worker message: the connection has left `streamRoomId` - drop its key store
 * (unregistering its keys) and abort any decode pipeline still running for it.
 * @internal
 */
export interface CloseRoomEvent {
    operation: "closeRoom";
    streamRoomId: string;
}

/**
 * Union of all messages sent from the main thread to the E2EE worker.
 * @internal
 */
export type WorkerInboundEvent =
    | EncodeEvent
    | DecodeEvent
    | SetKeysEvent
    | StopEvent
    | CloseRoomEvent;

// ---- Outbound messages (worker → main thread) ----

/**
 * Worker reply: confirms a setKeys message has been applied.
 * @internal
 */
export interface SetKeysAckEvent {
    operation: "setKeys-ack";
}

/**
 * Worker reply: a setKeys message failed to apply (e.g. an invalid key length or
 * a key-import error). Lets the main thread reject its pending `setKeys` promise
 * instead of waiting forever for an ack that will never arrive.
 * @internal
 */
export interface SetKeysNackEvent {
    operation: "setKeys-nack";
    error?: string;
}

/**
 * Worker event: debug payload forwarded to the main thread.
 * @internal
 */
export interface DebugEvent {
    type: "debug";
    data: unknown;
}

/**
 * Worker event: error payload forwarded to the main thread.
 * @internal
 */
export interface ErrorEvent {
    type: "error";
    data: unknown;
}

/**
 * Union of all messages sent from the E2EE worker to the main thread.
 * @internal
 */
export type WorkerOutboundEvent = SetKeysAckEvent | SetKeysNackEvent | DebugEvent | ErrorEvent;
