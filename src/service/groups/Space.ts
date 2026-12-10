/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import type { LocationOrNone } from "../groupPaths.js";
// oxlint-disable-next-line no-unused-vars -- GroupApi is referenced by {@link} in JSDoc
import type { GroupApi, DecryptOptions } from "../GroupApi.js";
import { createGroupSubscription, type GenericEvent } from "../../events/subscriptions.js";
import {
    openGroupFile,
    sealGroupFile,
    type FileRange,
    type GroupFileReader,
    type GroupFileSealer,
} from "../fileStreams.js";
import {
    GroupEventSelectorType,
    GroupEventType,
    type DecryptedSpaceEnvelope,
    type PagingList,
    type PagingQuery,
    type SpaceDecryptOutcome,
    type SpaceLogEntry,
    type SpaceRoleChange,
    type SpaceRules,
    type SpaceState,
} from "../../Types.js";
import type { Subject, Place, ClientSpaceRecipient, SpaceChange } from "./types.js";
import { join, resumedAt, closeOnError, Core, spaceRecipients } from "./internal.js";
import { SequenceEncryptor } from "./SequenceEncryptor.js";
import { SequenceDecryptor } from "./SequenceDecryptor.js";

/**
 * One opened Space: one key for several Groups. See
 * {@link GroupApi.rotateSpaceKey} for the key ladder and
 * {@link GroupApi.encryptInSpace} for what a stale key means.
 *
 * Every writer must see each recipient Group's current key, or its writes
 * (`encrypt`, `encryptFile`, `encryptSequence`) fail with
 * `SPACE_RECIPIENT_UNAVAILABLE`, even under a freshly rotated key.
 */
export class Space<P = Place> {
    /** @internal */
    constructor(
        private readonly core: Core,
        readonly spaceId: string,
        readonly subject: Subject | undefined,
        /** Who created the Space (the signer of its first statement). Store it; {@link GroupClient.openSpace} needs it. */
        readonly createdBy: string,
    ) {}

    private at(place: P): LocationOrNone {
        return join(this.subject, place as unknown as Place);
    }

    /** The verified state of the Space: recipients, key version, metadata and `keyIsStale`. */
    state(): Promise<SpaceState> {
        return this.core.api.getSpace(this.spaceId);
    }
    /** Every change of the recipients and the key, verified from the creation; each entry gives what it changed. */
    log(query: PagingQuery): Promise<PagingList<SpaceLogEntry>> {
        return this.core.api.getSpaceLog(this.spaceId, query);
    }
    /** Encrypts `data` at `place` under the Space key. The writer must see the current key of every recipient Group (`SPACE_RECIPIENT_UNAVAILABLE` otherwise). */
    async encrypt(place: P, data: Uint8Array): Promise<Uint8Array> {
        return this.core.api.encryptInSpace(this.spaceId, this.at(place), data);
    }
    /** Check `origin.authorAccess`: the key alone does not say the author still had access. */
    async decrypt(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions,
    ): Promise<DecryptedSpaceEnvelope> {
        return this.core.api.decryptInSpace(this.spaceId, this.at(place), envelope, opts);
    }
    /** Reads many envelopes in one call; one result per item, a bad item does not stop the rest. Check `origin.authorAccess` on each. */
    async decryptMany(
        items: ReadonlyArray<{ place: P; envelope: Uint8Array; options: DecryptOptions }>,
    ): Promise<SpaceDecryptOutcome[]> {
        return this.core.api.decryptManyInSpace(
            this.spaceId,
            items.map((item) => ({
                location: this.at(item.place),
                envelope: item.envelope,
                options: item.options,
            })),
        );
    }
    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(space.encryptFile(place))`. */
    encryptFile(place: P): GroupFileSealer {
        return sealGroupFile(
            this.core.api,
            this.core.api.beginFileEncryptionInSpace(this.spaceId, this.at(place)),
        );
    }
    /** Reads a file written at `place`, as a stream; `info.authorAccess` says whether its author is a recipient now. */
    async openFile(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions & FileRange,
    ): Promise<GroupFileReader> {
        const api = this.core.api;
        return openGroupFile(
            api,
            await api.beginFileDecryptionInSpace(this.spaceId, this.at(place), envelope, opts),
            opts,
        );
    }
    /** Writes a sequence at `place`, as a stream: data in, packets out. See {@link SequenceEncryptor}. */
    async encryptSequence(
        place: P,
        opts: { checkpointEvery?: number } = {},
    ): Promise<SequenceEncryptor> {
        const api = this.core.api;
        const handle = await api.beginSequenceInSpace(
            this.spaceId,
            this.at(place),
            opts.checkpointEvery,
        );
        return new SequenceEncryptor(
            api,
            handle,
            await closeOnError(api, handle, () => api.getSequenceHeader(handle)),
        );
    }
    /** Reads a sequence written at `place`; `spaceOrigin` on the reader says who wrote it and whether they still have access. */
    async decryptSequence(
        place: P,
        header: Uint8Array,
        opts: DecryptOptions & { resumeFrom?: Uint8Array },
    ): Promise<SequenceDecryptor> {
        const api = this.core.api;
        const handle = await api.openSequenceInSpace(
            this.spaceId,
            this.at(place),
            header,
            opts,
            opts.resumeFrom,
        );
        const [from, origin] = await closeOnError(api, handle, () =>
            Promise.all([resumedAt(api, opts.resumeFrom), api.getSpaceSequenceOrigin(handle)]),
        );
        return new SequenceDecryptor(api, handle, from, origin);
    }

    // ── recipients, roles and rules: as the Space's rules allow (the Bridge enforces them) ──
    /** One wrap of the current key each; they read the earlier versions down the key ladder. Needs `addGroupRecipients` for a Group, `addUserRecipients` for a user (and `changeRoles` for a manager). A Group named by its subject must be visible to you (its member, or created with `visibleTo: "context"`). */
    async addRecipients(recipients: ClientSpaceRecipient[]): Promise<void> {
        return this.core.api.addSpaceRecipients(
            this.spaceId,
            await spaceRecipients(this.core, recipients),
        );
    }
    /** Makes a new key the removed do not get. @returns the new key version */
    async removeRecipients(
        recipients: Array<{ subject: Subject } | { group: string } | { userId: string }>,
    ): Promise<number> {
        return this.core.api.removeSpaceRecipients(
            this.spaceId,
            await Promise.all(
                recipients.map(async (r) =>
                    "subject" in r ? { group: await this.core.groupIdOf(r.subject) } : r,
                ),
            ),
        );
    }
    /** Replaces the Space key, for example right after a recipient Group removed someone. Needs `rotateKey` (any recipient by default). @returns the new key version */
    rotateKey(): Promise<number> {
        return this.core.api.rotateSpaceKey(this.spaceId);
    }
    /**
     * Changes recipients' roles; no new key. Needs `changeRoles`. Roles are the Bridge's state, not signed.
     * A recipient Group may be named by its subject.
     * @param {Array} changes each recipient at most once, with its new role
     * @returns {Promise<void>} resolves once the Bridge has taken the change
     */
    async setRoles(
        changes: Array<
            | SpaceRoleChange
            | { subject: Subject; role: "user" | "manager" }
        >,
    ): Promise<void> {
        return this.core.api.setSpaceRoles(
            this.spaceId,
            await Promise.all(
                changes.map(async (c) =>
                    "subject" in c ? { group: await this.core.groupIdOf(c.subject), role: c.role } : c,
                ),
            ),
        );
    }
    /** @returns {Promise<SpaceRules>} the Space's rules as the Bridge serves them now (enforced by the Bridge, not signed) */
    async rules(): Promise<SpaceRules> {
        return (await this.state()).rules;
    }
    /**
     * Changes the rules named; rules not named stay as they are, and at least one must be named. No new key.
     * Needs `changeRules`. The rules are the Bridge's state, not signed.
     * @param {Partial<SpaceRules>} rules the rules to change
     * @returns {Promise<void>} resolves once the Bridge has taken the change
     */
    updateRules(rules: Partial<SpaceRules>): Promise<void> {
        return this.core.api.updateSpaceRules(this.spaceId, rules);
    }
    /**
     * Calls back when this Space changes or is deleted (`event.data.changeKind`
     * says which; `"deleted"` for a deletion). The event is a hint from the
     * Bridge; `state()` after it reads and verifies.
     * @param {Function} callback called with each change
     * @returns {Promise<Function>} a function that stops listening
     */
    async onChange(callback: (event: GenericEvent<SpaceChange>) => void): Promise<() => Promise<void>> {
        const events = await this.core.eventManager();
        const selector = GroupEventSelectorType.SPACE_ID;
        const ids = await events.subscribe([
            createGroupSubscription({
                type: GroupEventType.SPACE_UPDATE,
                selector,
                id: this.spaceId,
                callbacks: [callback],
            }),
            createGroupSubscription({
                type: GroupEventType.SPACE_DELETE,
                selector,
                id: this.spaceId,
                callbacks: [
                    (event) =>
                        callback({ ...event, data: { ...event.data, changeKind: "deleted" } }),
                ],
            }),
        ]);
        return () => events.unsubscribe(ids);
    }
    /**
     * Needs `editPublicMeta`. The Bridge's word, unsigned. `SPACE_VERSION_MISMATCH` when the Space moved: read `state()` and retry.
     * @param {Uint8Array} meta at most 64 KiB of content
     * @param {number} version the version it replaces
     * @returns {Promise<void>} resolves once it is written
     */
    updatePublicMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateSpacePublicMeta(this.spaceId, meta, version);
    }
    /**
     * Needs `editPrivateMeta` (PrivMX Bridge refuses anyone else); sealed under the Space's key and signed by the writer.
     * `SPACE_VERSION_MISMATCH` when the Space moved: read `state()` and retry.
     * @param {Uint8Array} meta at most 64 KiB of content
     * @param {number} version the version it replaces
     * @returns {Promise<void>} resolves once it is written
     */
    updatePrivateMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateSpacePrivateMeta(this.spaceId, meta, version);
    }
    /** Deletes the Space. Managers only. */
    delete(): Promise<void> {
        return this.core.api.deleteSpace(this.spaceId);
    }
}
