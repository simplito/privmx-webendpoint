import { vi } from "vitest";
import { setGlobalEmCrypto } from "../../../crypto/index.js";
import { Key } from "../../../Types.js";
import { KeyStore } from "../../KeyStore.js";
import { parseFrameV2 } from "../frameV2.js";

// ---- fake worker global -----------------------------------------------------

type Listener = (ev: { data: unknown }) => void;

/** Stand-in for the worker's `self`: collects outbound posts, dispatches inbound. */
class FakeSelf {
    readonly posted: Array<Record<string, unknown>> = [];
    private readonly listeners = new Set<Listener>();

    addEventListener(type: string, fn: Listener): void {
        if (type === "message") this.listeners.add(fn);
    }
    postMessage(msg: Record<string, unknown>): void {
        this.posted.push(msg);
    }
    /** Deliver a main-thread → worker message. */
    send(data: unknown): void {
        for (const fn of this.listeners) fn({ data });
    }
    acks(): Array<Record<string, unknown>> {
        return this.posted.filter((m) => m.operation === "setKeys-ack");
    }
}

let fakeSelf: FakeSelf;

beforeAll(async () => {
    setGlobalEmCrypto();
    fakeSelf = new FakeSelf();
    vi.stubGlobal("self", fakeSelf);
    // Imported for its side effect: it registers the message listener on `self`.
    await import("../worker.js");
});

afterAll(() => {
    vi.unstubAllGlobals();
});

// ---- helpers ----------------------------------------------------------------

const key = (keyId: string, byte: number): Key => ({
    keyId,
    key: new Uint8Array(32).fill(byte),
    type: 0,
});

/** The epoch the worker will tag frames with for a room holding only `keyId`. */
async function epochOf(keyId: string, byte: number): Promise<number> {
    const ks = new KeyStore();
    await ks.setKeys([key(keyId, byte)]);
    const epoch = ks.getEncryptionEpoch();
    ks.dispose();
    return epoch;
}

/** Hand the worker a room's key set and wait for its ack. */
async function setKeys(streamRoomId: string, keys: Key[]): Promise<void> {
    const before = fakeSelf.acks().length;
    fakeSelf.send({ operation: "setKeys", streamRoomId, keys });
    for (let i = 0; i < 100 && fakeSelf.acks().length === before; i++) {
        await new Promise((resolve) => setTimeout(resolve, 0));
    }
    expect(fakeSelf.acks().length).toBe(before + 1);
}

/** One 1-byte-header audio frame, as the encode pipeline receives it. */
function audioFrame(body: number[]): { data: ArrayBuffer } {
    const buf = new ArrayBuffer(1 + body.length);
    const view = new Uint8Array(buf);
    view[0] = 0xaa;
    view.set(body, 1);
    return { data: buf };
}

/**
 * Runs one frame through the worker's encode pipeline for `streamRoomId` and
 * returns what came out the other end (empty when the frame was dropped).
 */
async function encodeInRoom(
    streamRoomId: string,
    frame: { data: ArrayBuffer },
): Promise<Array<{ data: ArrayBuffer }>> {
    const out: Array<{ data: ArrayBuffer }> = [];
    const readableStream = new ReadableStream({
        start(controller) {
            controller.enqueue(frame);
            controller.close();
        },
    });
    const done = new Promise<void>((resolve) => {
        const writableStream = new WritableStream({
            write(chunk) {
                out.push(chunk as { data: ArrayBuffer });
            },
            close: resolve,
            abort: () => resolve(),
        });
        fakeSelf.send({
            operation: "encode",
            streamRoomId,
            kind: "audio",
            readableStream,
            writableStream,
        });
    });
    await done;
    return out;
}

// ---- tests ------------------------------------------------------------------

describe("E2EE worker: one key store per stream room", () => {
    it("keeps each room's keys when another room's keys are set", async () => {
        const epochA = await epochOf("key-room-a", 0x11);
        const epochB = await epochOf("key-room-b", 0x22);
        expect(epochA).not.toBe(epochB); // otherwise the assertions below prove nothing

        await setKeys("room-a", [key("key-room-a", 0x11)]);
        await setKeys("room-b", [key("key-room-b", 0x22)]);

        // Room A was keyed first: before the fix, room B's setKeys replaced the
        // single shared store and room A encrypted with room B's key.
        const [outA] = await encodeInRoom("room-a", audioFrame([1, 2, 3, 4]));
        const [outB] = await encodeInRoom("room-b", audioFrame([1, 2, 3, 4]));

        expect(parseFrameV2(outA.data)?.epoch).toBe(epochA);
        expect(parseFrameV2(outB.data)?.epoch).toBe(epochB);
    });

    it("re-keying one room leaves the other room's key set alone", async () => {
        await setKeys("room-c", [key("key-room-c", 0x33)]);
        await setKeys("room-d", [key("key-room-d", 0x44)]);

        // Rotate room D only.
        await setKeys("room-d", [key("key-room-d-rotated", 0x55)]);

        const [outC] = await encodeInRoom("room-c", audioFrame([9, 9, 9]));
        const [outD] = await encodeInRoom("room-d", audioFrame([9, 9, 9]));

        expect(parseFrameV2(outC.data)?.epoch).toBe(await epochOf("key-room-c", 0x33));
        expect(parseFrameV2(outD.data)?.epoch).toBe(await epochOf("key-room-d-rotated", 0x55));
    });

    it("closeRoom drops only that room's keys", async () => {
        await setKeys("room-e", [key("key-room-e", 0x66)]);
        await setKeys("room-f", [key("key-room-f", 0x77)]);

        fakeSelf.send({ operation: "closeRoom", streamRoomId: "room-e" });

        // No key left for room E: the frame is dropped rather than sent in clear.
        expect(await encodeInRoom("room-e", audioFrame([5, 5, 5]))).toEqual([]);

        const [outF] = await encodeInRoom("room-f", audioFrame([5, 5, 5]));
        expect(parseFrameV2(outF.data)?.epoch).toBe(await epochOf("key-room-f", 0x77));
    });
});
