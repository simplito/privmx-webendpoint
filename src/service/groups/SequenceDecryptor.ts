/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import type { GroupApi } from "../GroupApi.js";
import { type EnvelopeAuthor, type SpaceOrigin } from "../../Types.js";

/** What a {@link SequenceDecryptor} emits, one per packet. */
export type SequenceEvent =
    /**
     * Decrypted, in place, but not yet confirmed to be the author's: another member could have forged it.
     * After a `rejected` mark, items already seen may come again: de-duplicate by `index`.
     */
    | { kind: "item"; index: number; data: Uint8Array; missing: number }
    /**
     * A mark verified: items `from .. to-1` are exactly what the author wrote.
     * `verifiedUpTo` is where the confirmed prefix ends: items `0 .. verifiedUpTo-1`
     * are all the author's. It reaches `to` only when nothing before `from` is
     * left unconfirmed - after a rejected mark it stays at the gap.
     * `closed`: the author wrote nothing after `to`, and everything up to it is confirmed.
     */
    | { kind: "verified"; from: number; to: number; verifiedUpTo: number; closed: boolean }
    /** A packet that was refused: earlier or repeated, forged, or a mark the items read do not match. */
    | { kind: "rejected"; error: unknown };

/**
 * A sequence being read, as a stream: packets in, {@link SequenceEvent}s out.
 * A bad packet does not end the stream; it comes out as `rejected`.
 *
 * Apply only what a `verified` mark covers. An `item` is not yet confirmed to be
 * the author's: show it as pending at most, and de-duplicate by `index`.
 *
 * @example
 * const dec = await group.decryptSequence(["doc", id(docId), "ops"], header, { expectedAuthor });
 * const pending = new Map<number, Uint8Array>();
 * socketSource.pipeThrough(dec).pipeTo(new WritableStream({
 *     write(e) {
 *         if (e.kind === "item") pending.set(e.index, e.data);
 *         else if (e.kind === "verified") {
 *             for (let i = e.from; i < e.to; i++) { apply(pending.get(i)!); pending.delete(i); }
 *         } else report(e.error);   // "rejected": a forged, repeated or mismatched packet
 *     },
 * }));
 */
export class SequenceDecryptor extends TransformStream<Uint8Array, SequenceEvent> {
    /** Items below this index are confirmed to be the author's: a prefix with no gap. */
    verifiedUpTo = 0;
    /** The author closed the sequence, and everything up to the close is confirmed. */
    closed = false;
    /** For a sequence read from a Space: who wrote it, and how they had access. */
    readonly spaceOrigin?: SpaceOrigin;
    /**
     * For a sequence read from a Group: who wrote it. `role` is confirmed again at each `verified` mark, and is
     * `null` once they are no longer a member: they keep the sequence key, so what follows may not be welcome.
     */
    author?: EnvelopeAuthor;

    /**
     * @internal
     * @param resumedAt the count of the mark reading resumed from: the items it already confirmed
     * @param writer who wrote the sequence: `spaceOrigin` when read from a Space, `author` from a Group
     */
    constructor(
        api: GroupApi,
        handle: number,
        resumedAt = 0,
        { spaceOrigin, author }: { spaceOrigin?: SpaceOrigin; author?: EnvelopeAuthor } = {},
    ) {
        const free = () => api.closeSequence(handle).catch(() => {});
        const transformer: Transformer<Uint8Array, SequenceEvent> & {
            cancel?: () => Promise<void>;
        } = {
            transform: async (packet, out) => {
                try {
                    if ((await api.peekSequenceItem(packet)).isMark) {
                        const { attestedFrom, attestedItems, closed } =
                            await api.verifySequenceMark(handle, packet);
                        if (this.author) this.author = await api.getSequenceAuthor(handle);
                        // Only a mark that starts inside the confirmed prefix extends it: after a rejected
                        // mark, the items before `attestedFrom` may hold a forgery.
                        if (attestedFrom <= this.verifiedUpTo) {
                            this.verifiedUpTo = Math.max(this.verifiedUpTo, attestedItems);
                        }
                        this.closed ||= closed && this.verifiedUpTo === attestedItems;
                        out.enqueue({
                            kind: "verified",
                            from: attestedFrom,
                            to: attestedItems,
                            verifiedUpTo: this.verifiedUpTo,
                            closed: this.closed,
                        });
                    } else {
                        const { index, data, missing } = await api.readSequenceItem(handle, packet);
                        out.enqueue({ kind: "item", index, data, missing });
                    }
                } catch (error) {
                    out.enqueue({ kind: "rejected", error });
                }
            },
            flush: free,
            cancel: free,
        };
        super(transformer);
        this.verifiedUpTo = resumedAt;
        this.spaceOrigin = spaceOrigin;
        this.author = author;
    }
}
