import * as events from "./WorkerEvents.js";
import { KeyStore } from "../KeyStore.js";
import { EncryptTransform, TransformContext } from "./EncryptTransform.js";

/**
 * One key store (and its transform) per stream room. A single `Connection` can
 * be joined to several rooms at once and each room has its own key set, so a
 * shared store would let the newest room's keys displace the others' and break
 * media in every room but that one.
 */
const rooms = new Map<string, { keyStore: KeyStore; encryptTransform: EncryptTransform }>();

function roomE2ee(streamRoomId: string): {
    keyStore: KeyStore;
    encryptTransform: EncryptTransform;
} {
    let room = rooms.get(streamRoomId);
    if (!room) {
        const keyStore = new KeyStore();
        room = { keyStore, encryptTransform: new EncryptTransform(keyStore) };
        rooms.set(streamRoomId, room);
    }
    return room;
}

// Active decode pipelines keyed by track id - so stop() can cancel them, and
// so leaving a room cancels the pipelines that belong to it.
const sessions = new Map<string, { controller: AbortController; streamRoomId: string }>();

// ---------------------------------------------------------------------------
// RTCRtpScriptTransform entry point (modern browsers)
// ---------------------------------------------------------------------------

interface RTCTransformEvent extends Event {
    transformer: {
        options: unknown;
        readable: ReadableStream<unknown>;
        writable: WritableStream<unknown>;
    };
}

interface TransformerOptions {
    operation: "encode" | "decode";
    kind: "audio" | "video";
    streamRoomId: string;
    id?: string;
}

if ((self as unknown as { RTCTransformEvent: unknown }).RTCTransformEvent) {
    (self as unknown as { onrtctransform: (event: RTCTransformEvent) => void }).onrtctransform = (
        event: RTCTransformEvent,
    ) => {
        const options = event.transformer.options as TransformerOptions | undefined;
        if (!options) {
            postError("onrtctransform: options is undefined");
            return;
        }
        const { operation, kind, id, streamRoomId } = options;
        if (!streamRoomId) {
            postError("onrtctransform: streamRoomId is missing");
            return;
        }
        handleTransform(
            { id, streamRoomId },
            operation,
            kind ?? "video",
            event.transformer.readable,
            event.transformer.writable,
        );
    };
}

// ---------------------------------------------------------------------------
// EncodedStreams / postMessage entry point (fallback)
// ---------------------------------------------------------------------------

self.addEventListener("message", (event: MessageEvent<events.WorkerInboundEvent>) => {
    if (!event?.data || typeof event.data !== "object" || !event.data.operation) return;
    const msg = event.data;

    if (msg.operation === "encode") {
        handleTransform(
            { streamRoomId: msg.streamRoomId },
            msg.operation,
            msg.kind ?? "video",
            msg.readableStream,
            msg.writableStream,
        );
    } else if (msg.operation === "decode") {
        handleTransform(
            { id: msg.id, streamRoomId: msg.streamRoomId },
            msg.operation,
            msg.kind ?? "video",
            msg.readableStream,
            msg.writableStream,
        );
    } else if (msg.operation === "setKeys") {
        roomE2ee(msg.streamRoomId)
            .keyStore.setKeys(msg.keys)
            .then(() => {
                const ack: events.SetKeysAckEvent = { operation: "setKeys-ack" };
                (self as unknown as Worker).postMessage(ack);
            })
            .catch((err) => {
                // Report the failure so the main thread rejects its pending
                // promise instead of hanging on an ack that will never come.
                // setKeys is atomic, so the previous key set is still intact.
                const nack: events.SetKeysNackEvent = {
                    operation: "setKeys-nack",
                    error: String(err),
                };
                (self as unknown as Worker).postMessage(nack);
            });
    } else if (msg.operation === "stop") {
        const session = sessions.get(msg.id);
        if (session) {
            session.controller.abort();
            sessions.delete(msg.id);
        }
    } else if (msg.operation === "closeRoom") {
        for (const [id, session] of sessions) {
            if (session.streamRoomId === msg.streamRoomId) {
                session.controller.abort();
                sessions.delete(id);
            }
        }
        rooms.get(msg.streamRoomId)?.keyStore.dispose();
        rooms.delete(msg.streamRoomId);
    }
});

// ---------------------------------------------------------------------------
// Transform pipeline helpers
// ---------------------------------------------------------------------------

function handleTransform(
    context: TransformContext,
    operation: "encode" | "decode",
    kind: string,
    readableStream: ReadableStream<unknown>,
    writableStream: WritableStream<unknown>,
): void {
    const { encryptTransform } = roomE2ee(context.streamRoomId);
    if (operation === "encode") {
        const transform = new TransformStream({
            async transform(encodedFrame, controller) {
                // A throw would error the TransformStream and permanently stop
                // this track; drop the frame instead (never enqueue plaintext).
                try {
                    await encryptTransform.encryptFrame(
                        encodedFrame as RTCEncodedAudioFrame | RTCEncodedVideoFrame,
                        kind,
                        controller,
                    );
                } catch (err) {
                    postError(err);
                }
            },
        });
        readableStream.pipeThrough(transform).pipeTo(writableStream).catch(logPipelineError);
    } else {
        const abort = new AbortController();
        const transform = new TransformStream({
            async transform(encodedFrame, controller) {
                // Pass through on failure, matching the unknown-key/failed-AEAD
                // behaviour, so the TransformStream never errors permanently.
                try {
                    await encryptTransform.decryptFrame(
                        encodedFrame as RTCEncodedVideoFrame | RTCEncodedAudioFrame,
                        controller,
                    );
                } catch (err) {
                    postError(err);
                    try {
                        controller.enqueue(encodedFrame);
                    } catch {
                        // controller already errored - nothing more to salvage
                    }
                }
            },
        });

        const pipeline = readableStream
            .pipeThrough(transform, { signal: abort.signal })
            .pipeTo(writableStream, { signal: abort.signal })
            .catch(logPipelineError);

        if (context.id) {
            sessions.set(context.id, { controller: abort, streamRoomId: context.streamRoomId });
        }

        void pipeline;
    }
}

function logPipelineError(err: unknown): void {
    if (!String(err).includes("Destination stream closed") && !String(err).includes("AbortError")) {
        postError(err);
    }
}

function postError(msg: unknown): void {
    const err: events.ErrorEvent = { type: "error", data: msg };
    (self as unknown as Worker).postMessage(err);
}
