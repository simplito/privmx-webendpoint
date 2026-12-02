/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import type { GroupApi } from "../GroupApi.js";

/**
 * A sequence being written, as a stream: data in, packets out. See
 * "Sequences" on {@link GroupApi} for what a reader can rely on, and when.
 *
 * Store or send {@link header} first, then every packet from `readable`, in
 * order: items, and the marks (checkpoints) that let a reader confirm the
 * author. Closing `writable` signs the end; aborting it, or an error such as
 * `ENVELOPE_STALE_EPOCH` after a removal, ends the sequence without that
 * signature.
 *
 * @example
 * const enc = await group.encryptSequence(["doc", id(docId), "ops"]);
 * await backend.saveHeader(enc.header);
 * enc.readable.pipeTo(socketSink);
 * const w = enc.writable.getWriter();
 * await w.write(op);
 * await w.close(); // nothing follows
 */
export class SequenceEncryptor extends TransformStream<Uint8Array, Uint8Array> {
    /** The signed header. A reader needs it before any packet. */
    readonly header: Uint8Array;
    /** Emits a mark now, after the items written so far. */
    readonly checkpoint: () => Promise<void>;

    /** @internal */
    constructor(api: GroupApi, handle: number, header: Uint8Array) {
        let out!: TransformStreamDefaultController<Uint8Array>;
        // One call at a time, so a checkpoint never lands between an item and its mark.
        let queue: Promise<unknown> = Promise.resolve();
        const serial = <T>(step: () => Promise<T>): Promise<T> => {
            const next = queue.then(step);
            queue = next.catch(() => {});
            return next;
        };
        const free = () => api.closeSequence(handle).catch(() => {});
        const failed = async (e: unknown) => {
            await free();
            throw e;
        };
        const transformer: Transformer<Uint8Array, Uint8Array> & { cancel?: () => Promise<void> } =
            {
                start: (controller) => {
                    out = controller;
                },
                transform: (data) =>
                    serial(async () => {
                        const { item, mark } = await api.appendToSequence(handle, data);
                        out.enqueue(item);
                        if (mark) out.enqueue(mark);
                    }).catch(failed),
                flush: () =>
                    serial(async () => out.enqueue(await api.finishSequence(handle))).catch(failed),
                cancel: () => serial(free),
            };
        super(transformer);
        this.header = header;
        this.checkpoint = () =>
            serial(async () => out.enqueue(await api.checkpointSequence(handle)));
    }
}
