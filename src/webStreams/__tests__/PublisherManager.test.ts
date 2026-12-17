/**
 * The publisher side of a stream that carries data channels only: it has no
 * `MediaStream`, so every call that takes one has to cope with its absence.
 */
import { PublisherManager } from "../PublisherManager.js";
import type { AudioManager } from "../AudioManager.js";
import type { E2eeTransformManager } from "../E2eeTransformManager.js";
import type { PeerConnectionManager } from "../PeerConnectionManager.js";
import type { StreamRoomId, StreamTrack } from "../types/ApiTypes.js";

const ROOM = "room-1" as StreamRoomId;

function setup() {
    const pc = {
        addTrack: vi.fn(() => ({})),
        removeTrack: vi.fn(),
        getSenders: vi.fn(() => []),
        createDataChannel: vi.fn(() => ({ readyState: "connecting" })),
    };
    const pcm = {
        initialize: vi.fn(),
        getOrCreateConnection: vi.fn(() => ({ pc })),
        closePeerConnectionBySessionIfExists: vi.fn(),
    } as unknown as PeerConnectionManager;
    const audioManager = {
        watchLocalSender: vi.fn(),
        unwatchLocalSender: vi.fn(),
    } as unknown as AudioManager;
    const e2ee = {
        setupSenderTransform: vi.fn().mockResolvedValue(undefined),
    } as unknown as E2eeTransformManager;

    return {
        pc,
        manager: new PublisherManager(pcm, audioManager, e2ee),
        closed: (pcm as unknown as Record<string, { mock: { calls: unknown[] } }>)
            .closePeerConnectionBySessionIfExists,
    };
}

describe("PublisherManager without a local MediaStream", () => {
    it("adds a sender even when there is no stream to associate it with", async () => {
        const { manager, pc } = setup();
        const track = { id: "cam", kind: "video" } as MediaStreamTrack;

        await manager.updateLocalStream(ROOM, undefined, [track], []);

        // One argument: `addTrack(track, undefined)` is not the same call.
        expect(pc.addTrack).toHaveBeenCalledWith(track);
    });

    it("closes a publisher that never had a stream", async () => {
        const { manager, pc, closed } = setup();
        const dataTrack = { dataChannelMeta: { created: true, seq: 1 } } as StreamTrack;

        await manager.updateLocalStream(ROOM, undefined, [], [], [dataTrack]);
        expect(pc.createDataChannel).toHaveBeenCalled();

        expect(() => manager.stopAndClose(ROOM)).not.toThrow();
        expect(closed).toHaveBeenCalled();
    });
});
