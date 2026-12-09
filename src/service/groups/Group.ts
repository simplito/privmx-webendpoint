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
import {
    createGroupCustomEventSubscription,
    createGroupSubscription,
    type GenericEvent,
} from "../../events/subscriptions.js";
import {
    sealGroupFile,
    type FileRange,
    type GroupFileReader,
    type GroupFileSealer,
} from "../fileStreams.js";
import {
    GroupEventSelectorType,
    GroupEventType,
    type DecryptedAnonymousEnvelope,
    type DecryptedEnvelope,
    type DecryptedOutsiderEnvelope,
    type DecryptOutcome,
    type Group as GroupState,
    type GroupLogEntry,
    type GroupMemberToAdd,
    type GroupRoleChange,
    type GroupRules,
    type GroupRulesUpdate,
    type PagingList,
    type PagingQuery,
    type GroupCustomEventData,
} from "../../Types.js";
import type { GroupChange, GroupSignal, Subject, Place, ClientRecipient } from "./types.js";
import { verified, join, resumedAt, closeOnError, Core } from "./internal.js";
import { SequenceEncryptor } from "./SequenceEncryptor.js";
import { SequenceDecryptor } from "./SequenceDecryptor.js";

/**
 * One opened Group. It holds the Group's ID and its subject and forwards to
 * {@link GroupApi} with `location = subject + place`. It is a name, not a
 * snapshot: every call works on the Group's current verified state.
 *
 * An unbound Group has no subject: a `place` is then a full location, or `NO_LOCATION`.
 */
export class Group<P = Place> {
    /** @internal */
    constructor(
        private readonly core: Core,
        /** For passing to other modules (a container's grant list). Never read one back in from a server. */
        readonly groupId: string,
        readonly subject: Subject | undefined,
        /**
         * Who created the Group, from its verified history. Store it with your record when you create the
         * Group, and pass it to {@link GroupClient.open} as `createdBy`.
         */
        readonly createdBy: string,
    ) {}

    private at(place: P): LocationOrNone {
        return join(this.subject, place as unknown as Place);
    }

    /**
     * The Group's verified state: roster, rules, epoch (`keyVersion`) and metadata.
     * @throws {GroupClientError} when the Group did not verify
     */
    async state(): Promise<GroupState> {
        return verified(await this.core.api.getGroup(this.groupId));
    }
    /** The signed history of the Group, verified from its creation: who added, removed or promoted whom, and when. */
    log(query: PagingQuery): Promise<PagingList<GroupLogEntry>> {
        return this.core.api.getGroupLog(this.groupId, query);
    }

    // ── values ──
    /**
     * Seals `data` at `place` for the Group, signed as you, a member. Only the same `place` opens it.
     * @param opts.alsoFor further readers: other Groups or single users. For each, a Group named by its subject (`{ subject, createdBy }`) is looked up by its public key, which the caller sees only as its member or when that Group was created with `visibleTo: "context"` (the default is `"members"`); otherwise the call fails
     * @returns the envelope
     */
    async encrypt(
        place: P,
        data: Uint8Array,
        opts: { alsoFor?: ClientRecipient[] } = {},
    ): Promise<Uint8Array> {
        return this.core.api.encrypt(
            this.groupId,
            this.at(place),
            data,
            await this.core.alsoFor(opts.alsoFor),
        );
    }
    /** Reads a member's envelope written at `place`. `opts.expectedAuthor` is required (or `ANY_AUTHOR`); another author fails with `ENVELOPE_WRONG_AUTHOR`, and a signing key the user verifier refuses with `ENVELOPE_UNVERIFIED_AUTHOR`. */
    async decrypt(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions,
    ): Promise<DecryptedEnvelope> {
        return this.core.api.decrypt(this.groupId, this.at(place), envelope, opts);
    }
    /** Never throws for a bad item: each reports on its own. */
    async decryptMany(
        items: ReadonlyArray<{ place: P; envelope: Uint8Array; options: DecryptOptions }>,
    ): Promise<DecryptOutcome[]> {
        return this.core.api.decryptMany(
            this.groupId,
            items.map((item) => ({
                location: this.at(item.place),
                envelope: item.envelope,
                options: item.options,
            })),
        );
    }
    /** Written to this Group, and signed, by someone who is not in it. */
    async decryptFromOutsider(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions,
    ): Promise<DecryptedOutsiderEnvelope> {
        return this.core.api.decryptFromOutsider(this.groupId, this.at(place), envelope, opts);
    }
    /** Written to this Group, unsigned. */
    async decryptAnonymous(place: P, envelope: Uint8Array): Promise<DecryptedAnonymousEnvelope> {
        return this.core.api.decryptAnonymous(this.groupId, this.at(place), envelope);
    }

    // ── files, as streams ──
    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(group.encryptFile(place))`. `opts.alsoFor` as in {@link encrypt}. */
    encryptFile(place: P, opts: { alsoFor?: ClientRecipient[] } = {}): GroupFileSealer {
        const location = this.at(place);
        const api = this.core.api;
        return sealGroupFile(
            api,
            this.core
                .alsoFor(opts.alsoFor)
                .then((options) => api.beginFileEncryption(this.groupId, location, options)),
        );
    }
    /** Reads a member's file written at `place`, as a stream. `opts.from` / `opts.length` read part of it. */
    async openFile(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions & FileRange,
    ): Promise<GroupFileReader> {
        return this.core.api.openFile(this.groupId, this.at(place), envelope, opts);
    }
    /** Reads a file a writer from outside the Group wrote at `place`; the result names a sender, not an author. */
    async openFileFromOutsider(
        place: P,
        envelope: Uint8Array,
        opts: DecryptOptions & FileRange,
    ): Promise<GroupFileReader> {
        return this.core.api.openFileFromOutsider(this.groupId, this.at(place), envelope, opts);
    }
    /** Reads a file sent with no account (unsigned) at `place`. Never show it as written by a person. */
    async openAnonymousFile(
        place: P,
        envelope: Uint8Array,
        range: FileRange = {},
    ): Promise<GroupFileReader> {
        return this.core.api.openAnonymousFile(this.groupId, this.at(place), envelope, range);
    }

    // ── sequences, as streams ──
    /** @param opts.checkpointEvery a mark after this many items (default 64); 0: only on {@link SequenceEncryptor.checkpoint} */
    async encryptSequence(
        place: P,
        opts: { checkpointEvery?: number } = {},
    ): Promise<SequenceEncryptor> {
        const api = this.core.api;
        const handle = await api.beginSequence(this.groupId, this.at(place), opts.checkpointEvery);
        return new SequenceEncryptor(
            api,
            handle,
            await closeOnError(api, handle, () => api.getSequenceHeader(handle)),
        );
    }
    /** Reads a sequence written at `place`, as a stream of events. Apply only what a `verified` event covers; see {@link SequenceDecryptor}. */
    async decryptSequence(
        place: P,
        header: Uint8Array,
        opts: DecryptOptions & { resumeFrom?: Uint8Array },
    ): Promise<SequenceDecryptor> {
        const api = this.core.api;
        const handle = await api.openSequence(
            this.groupId,
            this.at(place),
            header,
            opts,
            opts.resumeFrom,
        );
        return new SequenceDecryptor(
            api,
            handle,
            await closeOnError(api, handle, () => resumedAt(api, opts.resumeFrom)),
        );
    }

    // ── membership ──
    /**
     * Adds members, each with their public key and role. The epoch does not move: grants and published keys
     * stay valid, and the newcomers read what was written before they arrived. Needs `addMembers`
     * (and `changeRoles` to add a manager).
     */
    add(members: GroupMemberToAdd[]): Promise<void> {
        return this.core.api.addGroupMembers(this.groupId, members);
    }
    /** @returns the new epoch */
    remove(userIds: string[]): Promise<number> {
        return this.core.api.removeGroupMembers(this.groupId, userIds);
    }
    /**
     * For members whose key was replaced and who no longer hold the old one. Starts a new epoch
     * and changes the Group's public key: build grants and published keys again.
     * @returns the new epoch
     */
    replaceMemberKey(userIds: string[]): Promise<number> {
        return this.core.api.replaceGroupMemberKeys(this.groupId, userIds);
    }
    /** Changes roles; nobody loses access. Needs `changeRoles` (and `addMembers` to promote, `removeMembers` to demote a manager). */
    setRoles(changes: GroupRoleChange[]): Promise<void> {
        return this.core.api.setGroupRoles(this.groupId, changes);
    }
    /**
     * Replaces the Group key without changing members. Starts a new epoch and changes the
     * Group's public key: build grants and published keys again.
     * @returns the new epoch
     */
    rotateKey(): Promise<number> {
        return this.core.api.rotateGroupKey(this.groupId);
    }
    /** Replaces the public metadata, readable by PrivMX Bridge. `version` is the current `publicMetaVersion` from `state()`; if someone changed it meanwhile, the call fails: read `state()` and retry. Needs `editPublicMeta`. */
    updatePublicMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateGroupPublicMeta(this.groupId, meta, version);
    }
    /** Replaces the private metadata, readable by members only. `version` is the current `privateMetaVersion` from `state()`; if someone changed it meanwhile, the call fails: read `state()` and retry. Needs `editPrivateMeta`. */
    updatePrivateMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateGroupPrivateMeta(this.groupId, meta, version);
    }
    /** @returns {Promise<GroupRules>} the Group's rules as the Bridge serves them now (enforced by the Bridge, not signed) */
    async rules(): Promise<GroupRules> {
        return (await this.state()).rules;
    }
    /**
     * Changes the rules named; the others stay. Needs `changeRules`.
     * @param {GroupRulesUpdate} rules the rules to change
     * @returns {Promise<void>} resolves once the Bridge has taken the change
     */
    updateRules(rules: GroupRulesUpdate): Promise<void> {
        return this.core.api.updateGroupRules(this.groupId, rules);
    }
    /**
     * `"context"` lets every user of the Context read the Group's signed
     * history: its whole membership, past members included. Going back to
     * `"members"` later does not take back what was read. Needs the
     * `changeVisibility` rule; a key rotation landing at the same time is
     * retried by the core.
     */
    setVisibility(visibleTo: "members" | "context"): Promise<void> {
        return this.core.api.setGroupVisibility(this.groupId, visibleTo);
    }
    /** Deletes the Group. Only managers; fails with `GROUP_IN_USE` while the Group still has access to a container. */
    delete(): Promise<void> {
        return this.core.api.deleteGroup(this.groupId);
    }

    // ── events ──
    /** Sends `data` on `channel`, sealed under the current key: to `users` only, or to every member when `users` is empty. */
    signal(channel: string, data: Uint8Array, users: string[] = []): Promise<void> {
        return this.core.api.sendCustomEvent(this.groupId, channel, data, users);
    }
    /**
     * Calls back when this Group changes or is deleted (`event.data.changeKind` is then `"deleted"`).
     * The event is a hint from the Bridge; read the Group again with `state()`, which verifies it.
     *
     * @returns a function that ends the subscription
     */
    async onChange(
        callback: (event: GenericEvent<GroupChange>) => void,
    ): Promise<() => Promise<void>> {
        const events = await this.core.eventManager();
        const selector = GroupEventSelectorType.GROUP_ID;
        const ids = await events.subscribe([
            createGroupSubscription({
                type: GroupEventType.GROUP_UPDATE,
                selector,
                id: this.groupId,
                callbacks: [callback],
            }),
            createGroupSubscription({
                type: GroupEventType.GROUP_DELETE,
                selector,
                id: this.groupId,
                callbacks: [
                    (event) =>
                        callback({ ...event, data: { ...event.data, changeKind: "deleted" } }),
                ],
            }),
        ]);
        return () => events.unsubscribe(ids);
    }
    /**
     * Calls back for every signal on `channel` whose payload opened and verified. A signal that did not
     * (`error` is set) goes to `opts.onError`, never to `callback`.
     *
     * @returns a function that ends the subscription
     */
    async onSignal(
        channel: string,
        callback: (signal: GroupSignal) => void,
        opts: { onError?: (event: GenericEvent<GroupCustomEventData>) => void } = {},
    ): Promise<() => Promise<void>> {
        if (typeof channel !== "string" || channel.length === 0)
            throw new TypeError("onSignal names the channel");
        const events = await this.core.eventManager();
        const deliver = (event: GenericEvent<GroupCustomEventData>) => {
            const e = event.data;
            if (e.error) return opts.onError?.(event);
            callback({
                channel: e.channelName,
                data: e.payload,
                senderPubKey: e.authorPubKey,
                claimedUserId: e.userId,
            });
        };
        const ids = await events.subscribe([
            createGroupCustomEventSubscription({
                channel,
                selector: GroupEventSelectorType.GROUP_ID,
                id: this.groupId,
                callbacks: [deliver],
            }),
        ]);
        return () => events.unsubscribe(ids);
    }
}
