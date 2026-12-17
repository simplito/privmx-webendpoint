/**
 * Track bookkeeping around publishStream/updateStream: the native and WebRTC
 * layers are mocked, so what is asserted is which tracks each call hands to
 * `updatePeerConnectionWithLocalStream` - the browser throws `InvalidAccessError`
 * when a track is added to a peer connection twice - and which data tracks it
 * is asked to open a channel for.
 */
import type { Mock } from "vitest";
import { StreamApi } from "../StreamApi.js";
import type { StreamApiNative } from "../../native/StreamApiNative.js";
import type { WebRtcClient } from "../../webStreams/WebRtcClient.js";

const PTR = 42;

function makeTrack(id: string, kind: "audio" | "video" = "video"): MediaStreamTrack {
    return { id, kind } as unknown as MediaStreamTrack;
}

/**
 * A data channel that stays in `connecting` - the state a channel created by
 * `updateStream` is in until the renegotiation completes - whose `open`, `close`
 * and `error` listeners the test fires by hand.
 */
function connectingChannel() {
    const listeners: Record<string, (event?: unknown) => void> = {};
    const channel = {
        readyState: "connecting",
        send: vi.fn(),
        close: vi.fn(),
        addEventListener: (name: string, fn: (event?: unknown) => void) => {
            listeners[name] = fn;
        },
        removeEventListener: vi.fn(),
    };
    return { channel, listeners };
}

function setup() {
    const native = {
        createStream: vi.fn().mockResolvedValue(1),
        getTurnCredentials: vi.fn().mockResolvedValue([]),
        publishStream: vi.fn().mockResolvedValue({ published: true }),
        updateStream: vi.fn().mockResolvedValue({ published: true }),
        encryptDataChannelMessage: vi.fn().mockResolvedValue(new Uint8Array([7])),
    } as unknown as StreamApiNative;

    // Opens the data channel of every data track the call was given, the way a
    // real peer connection does once the renegotiation completes.
    const openedChannels: { send: Mock; close: Mock }[] = [];
    const openDataChannels = (dataTracks?: { dataChannelMeta: Record<string, unknown> }[]) => {
        for (const dataTrack of dataTracks ?? []) {
            const channel = { readyState: "open", send: vi.fn(), close: vi.fn() };
            openedChannels.push(channel);
            dataTrack.dataChannelMeta.dataChannel = channel;
        }
    };

    const client = {
        setTurnCredentials: vi.fn().mockResolvedValue(undefined),
        createPeerConnectionWithLocalStream: vi
            .fn()
            .mockImplementation(async (_h, _r, _s, dataTracks) => openDataChannels(dataTracks)),
        updatePeerConnectionWithLocalStream: vi
            .fn()
            .mockImplementation(async (_r, _s, _a, _rm, dataTracks) =>
                openDataChannels(dataTracks),
            ),
        getStreamStateChangeDispatcher: () => ({
            addOnStateChangeListener: vi.fn(),
            removeOnStateChangeListener: vi.fn(),
        }),
    } as unknown as WebRtcClient;

    const api = new StreamApi(native, PTR, client);
    const mocked = client as unknown as Record<string, Mock>;
    return {
        api,
        native: native as unknown as Record<string, Mock>,
        client: mocked,
        openedChannels,
        addedTracks: (call: number) =>
            mocked.updatePeerConnectionWithLocalStream.mock.calls[call][2],
        removedTracks: (call: number) =>
            mocked.updatePeerConnectionWithLocalStream.mock.calls[call][3],
        addedDataTracks: (call: number) =>
            mocked.updatePeerConnectionWithLocalStream.mock.calls[call][4],
    };
}

// MediaStream is not implemented in the test environment; publishStream builds one.
beforeAll(() => {
    (globalThis as { MediaStream?: unknown }).MediaStream = class {
        constructor(public tracks: MediaStreamTrack[] = []) {}
        getTracks() {
            return this.tracks;
        }
        getAudioTracks() {
            return this.tracks.filter((t) => t.kind === "audio");
        }
        addTrack(track: MediaStreamTrack) {
            if (!this.tracks.includes(track)) this.tracks.push(track);
        }
        removeTrack(track: MediaStreamTrack) {
            this.tracks = this.tracks.filter((t) => t !== track);
        }
    };
});

describe("StreamApi track bookkeeping", () => {
    it("adds each track to the peer connection only once across updates", async () => {
        const { api, addedTracks } = setup();
        const [a, b, c] = [makeTrack("a"), makeTrack("b"), makeTrack("c")];

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: a });
        await api.publishStream(handle);

        await api.addStreamTrack(handle, { track: b });
        await api.updateStream(handle);

        await api.addStreamTrack(handle, { track: c });
        await api.updateStream(handle);

        expect(addedTracks(0)).toEqual([b]);
        // Without committing `published`, `b` would be handed over a second
        // time here and the browser would throw InvalidAccessError.
        expect(addedTracks(1)).toEqual([c]);
    });

    it("stops offering a removed track once the update went through", async () => {
        const { api, addedTracks, removedTracks } = setup();
        const [a, b] = [makeTrack("a"), makeTrack("b")];

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: a });
        await api.publishStream(handle);

        await api.removeStreamTrack(handle, { track: a });
        await api.updateStream(handle);

        await api.addStreamTrack(handle, { track: b });
        await api.updateStream(handle);

        expect(removedTracks(0)).toEqual([a]);
        expect(removedTracks(1)).toEqual([]);
        expect(addedTracks(1)).toEqual([b]);
    });

    it("un-stages a track whose update failed, and takes its sender back off", async () => {
        const { api, native, addedTracks, removedTracks } = setup();
        const [a, screen, camera] = [makeTrack("a"), makeTrack("screen"), makeTrack("camera")];

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: a });
        await api.publishStream(handle);

        native.updateStream.mockRejectedValueOnce(new Error("server said no"));
        await api.addStreamTrack(handle, { track: screen });
        await expect(api.updateStream(handle)).rejects.toThrow("server said no");

        // Rollback: the sender added moments earlier is removed again.
        expect(removedTracks(1)).toEqual([screen]);

        // The failed track is gone, so an unrelated update does not publish it
        // behind the application's back...
        await api.addStreamTrack(handle, { track: camera });
        await api.updateStream(handle);
        expect(addedTracks(2)).toEqual([camera]);

        // ...and the same browser track can simply be staged again.
        await expect(api.addStreamTrack(handle, { track: screen })).resolves.toBeTruthy();
    });

    it("keeps a removal staged when the update fails, and applies it on the next one", async () => {
        const { api, native, addedTracks, removedTracks } = setup();
        const [a, b] = [makeTrack("a"), makeTrack("b")];

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: a });
        await api.publishStream(handle);

        await api.removeStreamTrack(handle, { track: a });
        await api.addStreamTrack(handle, { track: b });
        native.updateStream.mockRejectedValueOnce(new Error("server said no"));
        await expect(api.updateStream(handle)).rejects.toThrow("server said no");

        // Call 0 is the failed update, call 1 the rollback of the addition.
        expect(addedTracks(0)).toEqual([b]);
        expect(removedTracks(0)).toEqual([a]);
        expect(removedTracks(1)).toEqual([b]);

        // The sender of `a` came off the connection before the failure, so the
        // removal stays staged - the next update renegotiates it...
        await api.updateStream(handle);
        expect(removedTracks(2)).toEqual([a]);

        // ...and only then is `a` gone for good.
        await api.updateStream(handle);
        expect(removedTracks(3)).toEqual([]);
    });

    it("keeps the error of a failed update even when the rollback fails too", async () => {
        const { api, native, client } = setup();
        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("a") });
        await api.publishStream(handle);

        await api.addStreamTrack(handle, { track: makeTrack("b") });
        native.updateStream.mockRejectedValueOnce(new Error("server said no"));
        client.updatePeerConnectionWithLocalStream
            .mockResolvedValueOnce(undefined) // the update itself
            .mockRejectedValueOnce(new Error("pc gone")); // the rollback

        await expect(api.updateStream(handle)).rejects.toThrow("server said no");
    });
});

describe("StreamApi data channels on update", () => {
    it("opens a data channel for a data track staged after the publish", async () => {
        const { api, addedDataTracks, openedChannels } = setup();

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("mic", "audio") });
        await api.publishStream(handle);

        const dataTrackId = await api.addStreamTrack(handle, { createDataChannel: true });
        await api.updateStream(handle);

        expect(addedDataTracks(0).map((t: { id: string }) => t.id)).toEqual([dataTrackId]);
        // Without a channel, sendData throws "There is no DataTrack ...".
        await expect(api.sendData(dataTrackId, new Uint8Array([1, 2, 3]))).resolves.toBeUndefined();
        expect(openedChannels).toHaveLength(1);
        expect(openedChannels[0].send).toHaveBeenCalledTimes(1);
    });

    it("does not open a second channel for a data track on the next update", async () => {
        const { api, addedDataTracks } = setup();

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("mic", "audio") });
        await api.publishStream(handle);

        await api.addStreamTrack(handle, { createDataChannel: true });
        await api.updateStream(handle);

        await api.addStreamTrack(handle, { track: makeTrack("cam") });
        await api.updateStream(handle);

        expect(addedDataTracks(1)).toEqual([]);
    });

    it("never re-opens the channel of a data track published with the stream", async () => {
        const { api, addedDataTracks } = setup();

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { createDataChannel: true });
        await api.publishStream(handle);

        await api.addStreamTrack(handle, { track: makeTrack("cam") });
        await api.updateStream(handle);

        expect(addedDataTracks(0)).toEqual([]);
    });

    /**
     * Publishes an audio track, then stages a data track whose channel is still
     * `connecting` when `updateStream` returns.
     */
    async function publishWithConnectingChannel() {
        const { api, client } = setup();
        const { channel, listeners } = connectingChannel();
        client.updatePeerConnectionWithLocalStream.mockImplementationOnce(
            async (
                _r: unknown,
                _s: unknown,
                _a: unknown,
                _rm: unknown,
                dataTracks: { dataChannelMeta: Record<string, unknown> }[],
            ) => {
                dataTracks[0].dataChannelMeta.dataChannel = channel;
            },
        );

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("mic", "audio") });
        await api.publishStream(handle);

        const dataTrackId = await api.addStreamTrack(handle, { createDataChannel: true });
        await api.updateStream(handle);
        return { api, dataTrackId, listeners };
    }

    it("waits for a channel that is still negotiating", async () => {
        const { api, dataTrackId, listeners } = await publishWithConnectingChannel();

        let sent = false;
        const sending = api.sendData(dataTrackId, new Uint8Array([1])).then(() => (sent = true));
        await Promise.resolve();
        expect(sent).toBe(false);

        listeners.open();
        await sending;
        expect(sent).toBe(true);
    });

    it("gives up on a channel that never finishes negotiating", async () => {
        vi.useFakeTimers();
        try {
            const { api, dataTrackId } = await publishWithConnectingChannel();

            // A renegotiation that never completes fires no event on the channel
            // at all, so only the timeout can end the wait.
            const sending = api.sendData(dataTrackId, new Uint8Array([1]));
            const rejected = expect(sending).rejects.toThrow("did not open within");
            await vi.advanceTimersByTimeAsync(15_000);
            await rejected;
        } finally {
            vi.useRealTimers();
        }
    });

    it("fails the send when the channel closes before it opens", async () => {
        const { api, dataTrackId, listeners } = await publishWithConnectingChannel();

        const sending = api.sendData(dataTrackId, new Uint8Array([1]));
        const rejected = expect(sending).rejects.toThrow("closed before it opened");
        listeners.close();
        await rejected;
    });

    it("closes the channel of a data track removed from a published stream", async () => {
        const { api, openedChannels } = setup();

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("mic", "audio") });
        const dataTrackId = await api.addStreamTrack(handle, { createDataChannel: true });
        await api.publishStream(handle);

        // A data-only track has no MediaStreamTrack to match on.
        await api.removeStreamTrack(handle, {});
        await api.updateStream(handle);

        expect(openedChannels[0].close).toHaveBeenCalled();
        await expect(api.sendData(dataTrackId, new Uint8Array([1]))).rejects.toThrow(
            "There is no DataTrack",
        );
    });

    it("closes the channel of a removed track that also carried media", async () => {
        const { api, openedChannels } = setup();
        const cam = makeTrack("cam");

        const handle = await api.createStream("room");
        const trackId = await api.addStreamTrack(handle, { track: cam, createDataChannel: true });
        await api.publishStream(handle);

        await api.removeStreamTrack(handle, { track: cam });
        await api.updateStream(handle);

        expect(openedChannels[0].close).toHaveBeenCalled();
        await expect(api.sendData(trackId, new Uint8Array([1]))).rejects.toThrow(
            "There is no DataTrack",
        );
    });

    it("un-stages and closes the channel of a data track whose update failed", async () => {
        const { api, native, openedChannels } = setup();

        const handle = await api.createStream("room");
        await api.addStreamTrack(handle, { track: makeTrack("mic", "audio") });
        await api.publishStream(handle);

        const dataTrackId = await api.addStreamTrack(handle, { createDataChannel: true });
        native.updateStream.mockRejectedValueOnce(new Error("server said no"));
        await expect(api.updateStream(handle)).rejects.toThrow("server said no");

        expect(openedChannels[0].close).toHaveBeenCalled();
        await expect(api.sendData(dataTrackId, new Uint8Array([1]))).rejects.toThrow(
            "There is no DataTrack",
        );
    });
});
