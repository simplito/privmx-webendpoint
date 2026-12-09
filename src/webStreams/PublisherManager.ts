import { StreamHandle, StreamRoomId, StreamTrack } from "./types/ApiTypes.js";
import { PeerConnectionManager, SessionId } from "./PeerConnectionManager.js";
import { AudioManager } from "./AudioManager.js";
import { E2eeTransformManager } from "./E2eeTransformManager.js";
import { logger } from "./Logger.js";

/**
 * Manages the publisher-side peer connection for a single stream room:
 * track setup, audio metering, and E2EE sender transform installation.
 * @internal
 */
export class PublisherManager {
    constructor(
        private readonly pcm: PeerConnectionManager,
        private readonly audioManager: AudioManager,
        private readonly e2eeTransformManager: E2eeTransformManager,
    ) {}

    /**
     * Creates the publisher `RTCPeerConnection` for `streamRoomId`, adds all
     * tracks from `stream` (starting audio level metering for audio tracks and
     * installing E2EE sender transforms), and creates an ordered data channel
     * for each entry in `dataTracks`.
     *
     * @returns the newly created `RTCPeerConnection`.
     */
    async createWithLocalStream(
        streamHandle: StreamHandle,
        streamRoomId: StreamRoomId,
        stream?: MediaStream,
        dataTracks?: StreamTrack[],
    ): Promise<RTCPeerConnection> {
        this.pcm.initialize(streamRoomId, "publisher", -1 as SessionId, streamHandle);
        const pc = this.pcm.getOrCreateConnection(streamRoomId, "publisher").pc;

        if (stream && stream.getTracks().length > 0) {
            for (const track of stream.getTracks()) {
                const sender = pc.addTrack(track, stream);
                if (track.kind === "audio") {
                    this.audioManager.watchLocalSender(sender);
                }
                await this.e2eeTransformManager.setupSenderTransform(
                    streamRoomId,
                    sender,
                    track.kind as "audio" | "video",
                );
            }
        }

        if (dataTracks) {
            for (const dataTrack of dataTracks) {
                const dc = pc.createDataChannel("JanusDataChannel", {
                    ordered: true,
                    negotiated: false,
                });
                dataTrack.dataChannelMeta.dataChannel = dc;
            }
        }

        return pc;
    }

    /**
     * Adds and removes tracks on the existing publisher connection for
     * `streamRoomId`. Audio level metering is started for newly added audio
     * tracks and stopped for removed ones. E2EE sender transforms are installed
     * on each newly added track.
     *
     * @returns the existing `RTCPeerConnection` after the track update.
     */
    async updateLocalStream(
        streamRoomId: StreamRoomId,
        localStream: MediaStream,
        tracksToAdd: MediaStreamTrack[],
        tracksToRemove: MediaStreamTrack[],
    ): Promise<RTCPeerConnection> {
        this.pcm.initialize(streamRoomId, "publisher");
        const pc = this.pcm.getOrCreateConnection(streamRoomId, "publisher").pc;

        for (const track of tracksToAdd) {
            const sender = pc.addTrack(track, localStream);
            if (track.kind === "audio") {
                this.audioManager.watchLocalSender(sender);
            }
            await this.e2eeTransformManager.setupSenderTransform(
                streamRoomId,
                sender,
                track.kind as "audio" | "video",
            );
        }

        for (const oldTrack of tracksToRemove) {
            if (oldTrack.kind === "audio") {
                this.audioManager.unwatchLocalSender(oldTrack);
            }
            const sender = pc.getSenders().find((s) => s.track === oldTrack);
            if (sender) pc.removeTrack(sender);
        }

        return pc;
    }

    /**
     * Creates an SDP offer on the publisher connection for `roomId`, sets it
     * as the local description, and returns the raw SDP string.
     * @throws if `createOffer` returns no SDP.
     */
    async createOffer(roomId: StreamRoomId): Promise<string> {
        const pc = this.pcm.getOrCreateConnection(roomId, "publisher").pc;
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (!offer.sdp) throw new Error("createOffer returned no SDP");
        return offer.sdp;
    }

    /**
     * Sets the remote SDP answer on the publisher connection for `roomId`.
     */
    async setRemoteDescription(roomId: StreamRoomId, sdp: string, type: RTCSdpType): Promise<void> {
        const pc = this.pcm.getOrCreateConnection(roomId, "publisher").pc;
        await pc.setRemoteDescription(new RTCSessionDescription({ sdp, type }));
    }

    /**
     * Stops audio level metering for all audio tracks in `stream` and closes
     * the publisher peer connection for `streamRoomId`.
     */
    stopAndClose(streamRoomId: StreamRoomId, stream: MediaStream): void {
        for (const track of stream.getAudioTracks()) {
            this.audioManager.unwatchLocalSender(track);
        }
        this.pcm.closePeerConnectionBySessionIfExists(streamRoomId, "publisher");
    }

    /**
     * Updates the Janus session ID for the publisher connection in `roomId`
     * and flushes any ICE candidates that were queued before the session was assigned.
     */
    updateSessionId(roomId: StreamRoomId, sessionId: SessionId): void {
        this.pcm.updateSessionForConnection(roomId, "publisher", sessionId);
    }

    /**
     * Closes the publisher peer connection for `roomId` and removes it from
     * the connection map. When no subscriber connection is left either, the
     * room has been left: its E2EE key store is released on the worker.
     */
    close(roomId: StreamRoomId): void {
        const roomLeft = this.pcm.closePeerConnectionBySessionIfExists(roomId, "publisher");
        if (roomLeft) {
            this.e2eeTransformManager.releaseRoom(roomId).catch((e) => {
                logger.warn("Failed to release E2EE keys for room", roomId, e);
            });
        }
    }
}
