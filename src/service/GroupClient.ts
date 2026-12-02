/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

/**
 * Groups and Spaces named by the entity of your app they serve.
 *
 * Everything here is built on the public methods of {@link GroupApi} and adds
 * no cryptography. A Group is addressed by its **subject** - the path of the
 * entity it belongs to, `["chat-app", "chat", id(chatId)]` - and every value is
 * bound to `subject + place`. The Group's ID follows from the subject, so
 * nothing your server stores decides which Group a device encrypts for.
 *
 * Whoever knows a subject before its Group exists can create that Group first.
 * The ways to create and open a Group differ in who can do that to you:
 *
 * - `create` + `open` - the Group of an entity. When you make the entity's
 *   identifier yourself, at random, right before `create`
 *   (`id(crypto.randomUUID())`), nobody knew the subject before the Group
 *   existed and a plain `open(subject)` is enough.
 *   When the identifier existed earlier or came from somewhere else (a row
 *   your server numbered), another user is caught instead: `create` fails with
 *   `GROUP_ALREADY_EXISTS`, and `open(subject, { createdBy })` fails when the
 *   Group's creator is not the one expected.
 * - `createImmutable` + `open({ immutableMembers })` - a subject you chose and a roster
 *   frozen for good; opening checks that the Group holds exactly the users
 *   you expect.
 * - `createUnbound` + `openUnbound` - no entity at all. The ID is trusted.
 *
 * Never "open it, and create it if it is not there": that is how a Group
 * someone else made under your subject gets used.
 */
import type { GroupApi, DecryptOptions, SharedDecryptOptions } from "./GroupApi.js";
import type { EventManager } from "../events/EventManager.js";
import {
    createGroupCustomEventSubscription,
    createGroupSubscription,
    type GenericEvent,
} from "../events/subscriptions.js";
import { openGroupFile, sealGroupFile, type FileRange, type GroupFileReader, type GroupFileSealer } from "./fileStreams.js";
import { NO_LOCATION, type Location, type LocationOrNone, type PathSegment } from "./groupPaths.js";
import { CoreErrorCode, GroupErrorCode } from "../native/NativeErrorCodes.js";
import { NativeError } from "../native/NativeError.js";
import {
    GroupEventSelectorType,
    GroupEventType,
    type DecryptedAnonymousEnvelope,
    type DecryptedEnvelope,
    type DecryptedOutsiderEnvelope,
    type DecryptedSharedEnvelope,
    type DecryptedSpaceEnvelope,
    type DecryptOutcome,
    type Group as GroupState,
    type GroupLogEntry,
    type GroupMemberToAdd,
    type GroupPublicKey,
    type GroupRoleChange,
    type GroupRules,
    type GroupRulesUpdate,
    type PagingList,
    type PagingQuery,
    type GroupChangedEventData,
    type GroupCustomEventData,
    type GroupDeletedEventData,
    type SpaceChangedEventData,
    type SpaceDecryptOutcome,
    type SpaceLogEntry,
    type SpaceOrigin,
    type SpaceState,
    type UserWithPubKey,
} from "../Types.js";

/**
 * A signal from the Group, as {@link Group.onSignal} delivers it: only signals whose payload opened and verified.
 */
export interface GroupSignal {
    channel: string;
    data: Uint8Array;
    /** The key that signed the signal, verified. To show a person, map it to a user with your own user list. */
    senderPubKey: string;
    /** The sender's user ID as PrivMX Bridge reported it. NOT authenticated: never show it as the sender on its own. */
    claimedUserId: string;
}

/** The path of the entity a Group or Space serves. */
export type Subject = Location;
/** A path under a subject: at least one segment, checked at runtime. */
export type Place = readonly PathSegment[];

/**
 * A check of this layer that failed. It is a `NativeError`, and `code` is a
 * `GroupErrorCode`, as on the errors the core throws for its own checks, so one
 * `instanceof NativeError` and one `switch (e.code)` handle both.
 */
export class GroupClientError extends NativeError {
    constructor(code: number, message: string) {
        super({
            code,
            name: "GroupClientError",
            scope: "Group",
            description: message,
            full: message,
        });
        Object.setPrototypeOf(this, GroupClientError.prototype);
    }
}

/** The constant name of a code, e.g. `GROUP_HISTORY_FORK`, or its hex value. */
function errorName(code: number): string {
    for (const table of [GroupErrorCode, CoreErrorCode] as Record<string, number>[]) {
        const name = Object.keys(table).find((key) => table[key] === code);
        if (name) return name;
    }
    return `0x${(code >>> 0).toString(16)}`;
}

/** Throws when the core could not verify the Group: its roster and rules would be the Bridge's word alone. */
function verified(state: GroupState): GroupState {
    if (state.statusCode !== 0) {
        throw new GroupClientError(
            state.statusCode,
            `the Group did not verify (${errorName(state.statusCode)}); its roster and rules are not shown`,
        );
    }
    return state;
}

/** A Group named by its subject, with the user who created it. */
export interface GroupBySubject {
    subject: Subject;
    /**
     * Who created that Group. Anyone who knows a subject can make a Group under
     * it first; this is what keeps a value from being wrapped for theirs.
     */
    createdBy: string;
}

/** A further reader of a value: a Group by its subject, a Group by its ID, or one user. */
export type ClientRecipient = GroupBySubject | { group: string } | { user: UserWithPubKey };

/** A recipient of a Space, with its role. */
export type ClientSpaceRecipient = ClientRecipient & { role: "user" | "manager" };

/**
 * How {@link GroupClient.open} checks the Group: by its creator, or by its frozen roster. One of the two is
 * required, so a Group someone else made under your subject is never opened by an unchecked call.
 */
export type OpenOptions =
    | {
          /**
           * The user who created the Group: `group.createdBy` from {@link GroupClient.create}, stored with your
           * record. Every signed statement of the Group names who created it (the verified `creator`); someone
           * else's fails with `GROUP_WRONG_CREATOR`.
           */
          createdBy: string;
          immutableMembers?: undefined;
      }
    | {
          /**
           * For a Group made with `createImmutable`: the users it must hold, exactly.
           * Anything else fails with `GROUP_MEMBERSHIP_MISMATCH`.
           */
          immutableMembers: string[];
          createdBy?: undefined;
      };

/** One Group to open with {@link GroupClient.openMany}: its subject, and the check {@link OpenOptions} names. */
export type OpenItem = { subject: Subject } & OpenOptions;

export type OpenOutcome = { ok: true; group: Group } | { ok: false; code: number };

/**
 * A named set of rules for a new Group. `"team"`: the defaults, managers run
 * the Group. `"open"`: as `"team"`, but any member may add members.
 */
export type RulesPreset = "team" | "open";

export interface CreateOptions {
    publicMeta?: Uint8Array;
    privateMeta?: Uint8Array;
    /** A preset, or the rules to set; a rule left out takes its default (see {@link GroupRules}). */
    rules?: RulesPreset | GroupRulesUpdate;
    visibleTo?: "members" | "context";
}

const PRESETS: Record<RulesPreset, GroupRulesUpdate | undefined> = {
    team: undefined,
    open: { addMembers: "members" },
};

/** Nobody adds or removes members, changes roles or changes the rules: the core's immutable preset. */
const IMMUTABLE: GroupRulesUpdate = { addMembers: "nobody", removeMembers: "nobody", changeRoles: "nobody", changeRules: "nobody" };

function rulesOf(rules: CreateOptions["rules"]): GroupRulesUpdate | undefined {
    if (typeof rules !== "string") return rules;
    if (!Object.prototype.hasOwnProperty.call(PRESETS, rules)) throw new TypeError(`no rules preset "${rules}"`);
    return PRESETS[rules];
}

const EMPTY = new Uint8Array(0);

function join(subject: Subject | undefined, place: LocationOrNone | Place): LocationOrNone {
    if (subject === undefined) {
        // No entity: a full location, or NO_LOCATION said out loud.
        return place as LocationOrNone;
    }
    if (place === NO_LOCATION || !Array.isArray(place) || place.length === 0) {
        throw new TypeError("a place under a subject needs at least one segment");
    }
    return [...subject, ...(place as Place)] as unknown as Location;
}

function isImmutable(rules: GroupRulesUpdate | undefined): boolean {
    return (Object.keys(IMMUTABLE) as Array<keyof GroupRules>).every((rule) => rules?.[rule] === "nobody");
}

function isDuplicate(e: unknown): boolean {
    const error = e as { name?: string; code?: number };
    return (
        error?.name === "DuplicateResourceIdException" ||
        (typeof error?.code === "number" &&
            (error.code & 0xffff) === (GroupErrorCode.DUPLICATE_RESOURCE_ID & 0xffff))
    );
}

// How many items the mark a reader resumed from covers. openSequence verified it, so its wire count is the author's.
async function resumedAt(api: GroupApi, resumeFrom?: Uint8Array): Promise<number> {
    return resumeFrom ? (await api.peekSequenceItem(resumeFrom)).index : 0;
}

// Frees a sequence handle when the step that follows its opening fails.
async function closeOnError<T>(api: GroupApi, handle: number, step: () => Promise<T>): Promise<T> {
    try {
        return await step();
    } catch (e) {
        await api.closeSequence(handle).catch(() => {});
        throw e;
    }
}

function codeOf(e: unknown): number {
    const code = (e as { code?: unknown })?.code;
    return typeof code === "number" && code !== 0 ? code : -1;
}

/** Shared by Group, GroupOutsider, Space and GroupClient: the api, the Context, and how a subject becomes an ID. */
class Core {
    constructor(
        readonly api: GroupApi,
        readonly contextId: string,
        readonly events?: () => Promise<EventManager>,
    ) {}

    async groupIdOf(subject: Subject): Promise<string> {
        return this.api.deriveGroupId(this.contextId, await this.api.encodePath(subject));
    }

    async eventManager(): Promise<EventManager> {
        if (!this.events) {
            throw new TypeError(
                "this GroupClient was made without an event manager; use connection.groups()",
            );
        }
        return this.events();
    }

    /** The ID of the Group of `subject`, once its signed rules say `createdBy` made it. */
    async groupOfSubject(named: GroupBySubject): Promise<string> {
        if (typeof named.createdBy !== "string" || named.createdBy.length === 0) {
            throw new TypeError("a Group named by its subject is named with the user who created it");
        }
        const groupId = await this.groupIdOf(named.subject);
        const key = await this.api.getGroupPublicKey(this.contextId, groupId);
        if (key.creator !== named.createdBy) {
            throw new GroupClientError(
                GroupErrorCode.GROUP_WRONG_CREATOR,
                `the Group was created by ${key.creator}`,
            );
        }
        return groupId;
    }

    async recipient(recipient: ClientRecipient): Promise<{ group: string } | { user: UserWithPubKey }> {
        if ("subject" in recipient) return { group: await this.groupOfSubject(recipient) };
        return "group" in recipient ? { group: recipient.group } : { user: recipient.user };
    }

    async alsoFor(recipients?: ClientRecipient[]) {
        return { alsoFor: await Promise.all((recipients ?? []).map((r) => this.recipient(r))) };
    }
}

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
        const transformer: Transformer<Uint8Array, Uint8Array> & { cancel?: () => Promise<void> } = {
            start: (controller) => {
                out = controller;
            },
            transform: (data) =>
                serial(async () => {
                    const { item, mark } = await api.appendToSequence(handle, data);
                    out.enqueue(item);
                    if (mark) out.enqueue(mark);
                }).catch(failed),
            flush: () => serial(async () => out.enqueue(await api.finishSequence(handle))).catch(failed),
            cancel: () => serial(free),
        };
        super(transformer);
        this.header = header;
        this.checkpoint = () => serial(async () => out.enqueue(await api.checkpointSequence(handle)));
    }
}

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
     * @internal
     * @param resumedAt the count of the mark reading resumed from: the items it already confirmed
     */
    constructor(api: GroupApi, handle: number, resumedAt = 0, spaceOrigin?: SpaceOrigin) {
        const free = () => api.closeSequence(handle).catch(() => {});
        const transformer: Transformer<Uint8Array, SequenceEvent> & { cancel?: () => Promise<void> } = {
            transform: async (packet, out) => {
                try {
                    if ((await api.peekSequenceItem(packet)).isMark) {
                        const { attestedFrom, attestedItems, closed } = await api.verifySequenceMark(handle, packet);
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
    }
}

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
    log(query: PagingQuery): Promise<PagingList<GroupLogEntry>> {
        return this.core.api.getGroupLog(this.groupId, query);
    }

    // ── values ──
    async encrypt(place: P, data: Uint8Array, opts: { alsoFor?: ClientRecipient[] } = {}): Promise<Uint8Array> {
        return this.core.api.encrypt(this.groupId, this.at(place), data, await this.core.alsoFor(opts.alsoFor));
    }
    async decrypt(place: P, envelope: Uint8Array, opts: DecryptOptions): Promise<DecryptedEnvelope> {
        return this.core.api.decrypt(this.groupId, this.at(place), envelope, opts);
    }
    /** Never throws for a bad item: each reports on its own. */
    async decryptMany(
        items: ReadonlyArray<{ place: P; envelope: Uint8Array; options: DecryptOptions }>,
    ): Promise<DecryptOutcome[]> {
        return this.core.api.decryptMany(
            this.groupId,
            items.map((item) => ({ location: this.at(item.place), envelope: item.envelope, options: item.options })),
        );
    }
    /** Written to this Group, and signed, by someone who is not in it. */
    async decryptFromOutsider(place: P, envelope: Uint8Array, opts: DecryptOptions): Promise<DecryptedOutsiderEnvelope> {
        return this.core.api.decryptFromOutsider(this.groupId, this.at(place), envelope, opts);
    }
    /** Written to this Group, unsigned. */
    async decryptAnonymous(place: P, envelope: Uint8Array): Promise<DecryptedAnonymousEnvelope> {
        return this.core.api.decryptAnonymous(this.groupId, this.at(place), envelope);
    }

    // ── files, as streams ──
    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(group.encryptFile(place))`. */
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
    async openFile(place: P, envelope: Uint8Array, opts: DecryptOptions & FileRange): Promise<GroupFileReader> {
        return this.core.api.openFile(this.groupId, this.at(place), envelope, opts);
    }
    async openFileFromOutsider(place: P, envelope: Uint8Array, opts: DecryptOptions & FileRange): Promise<GroupFileReader> {
        return this.core.api.openFileFromOutsider(this.groupId, this.at(place), envelope, opts);
    }
    async openAnonymousFile(place: P, envelope: Uint8Array, range: FileRange = {}): Promise<GroupFileReader> {
        return this.core.api.openAnonymousFile(this.groupId, this.at(place), envelope, range);
    }

    // ── sequences, as streams ──
    /** @param opts.checkpointEvery a mark after this many items (default 64); 0: only on {@link SequenceEncryptor.checkpoint} */
    async encryptSequence(place: P, opts: { checkpointEvery?: number } = {}): Promise<SequenceEncryptor> {
        const api = this.core.api;
        const handle = await api.beginSequence(this.groupId, this.at(place), opts.checkpointEvery);
        return new SequenceEncryptor(api, handle, await closeOnError(api, handle, () => api.getSequenceHeader(handle)));
    }
    async decryptSequence(
        place: P,
        header: Uint8Array,
        opts: DecryptOptions & { resumeFrom?: Uint8Array },
    ): Promise<SequenceDecryptor> {
        const api = this.core.api;
        const handle = await api.openSequence(this.groupId, this.at(place), header, opts, opts.resumeFrom);
        return new SequenceDecryptor(api, handle, await closeOnError(api, handle, () => resumedAt(api, opts.resumeFrom)));
    }

    // ── membership ──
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
    updatePublicMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateGroupPublicMeta(this.groupId, meta, version);
    }
    updatePrivateMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateGroupPrivateMeta(this.groupId, meta, version);
    }
    /** @returns {Promise<GroupRules>} the Group's signed rules, as of now */
    async rules(): Promise<GroupRules> {
        return (await this.state()).rules;
    }
    /**
     * Changes the rules named; the others stay. Needs `changeRules`.
     * @param {GroupRulesUpdate} rules the rules to change
     * @returns {Promise<void>} resolves once the signed change has landed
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
    delete(): Promise<void> {
        return this.core.api.deleteGroup(this.groupId);
    }

    // ── events ──
    /** Sends `data` to the members on `channel`, sealed under the current key. */
    signal(channel: string, data: Uint8Array, users: string[] = []): Promise<void> {
        return this.core.api.sendCustomEvent(this.groupId, channel, data, users);
    }
    /**
     * Calls back when this Group changes or is deleted. A deleted Group's event has no `changeKind`.
     * The event is a hint from the Bridge; read the Group again with `state()`, which verifies it.
     *
     * @returns a function that ends the subscription
     */
    async onChange(
        callback: (event: GenericEvent<GroupChangedEventData | GroupDeletedEventData>) => void,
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
                callbacks: [callback],
            }),
        ]);
        return () => events.unsubscribe(ids);
    }
    /**
     * Calls back for every signal on `channel` whose payload opened and verified. A signal that did not
     * (`statusCode !== 0`) goes to `opts.onError`, never to `callback`.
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
            if (e.statusCode !== 0) return opts.onError?.(event);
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

/**
 * A Group as seen by someone who is not in it: they can write to it and read
 * nothing, not even what they wrote. From {@link GroupClient.openForWriting}
 * (signed as the caller) or {@link GroupClient.anonymousWriter} (unsigned, from
 * a published key, with no request to the Bridge).
 */
export class GroupOutsider {
    /** @internal */
    constructor(
        private readonly core: Core,
        private readonly groupId: string,
        private readonly subject: Subject,
        private readonly groupPubKey?: string,
    ) {}

    async encrypt(place: Place, data: Uint8Array, opts: { alsoFor?: ClientRecipient[] } = {}): Promise<Uint8Array> {
        const location = join(this.subject, place);
        if (this.groupPubKey !== undefined) {
            if (opts.alsoFor?.length) throw new TypeError("an anonymous writer has no further recipients");
            return this.core.api.encryptAnonymously(this.groupId, this.groupPubKey, location, data);
        }
        return this.core.api.encryptAsOutsider(
            this.core.contextId,
            this.groupId,
            location,
            data,
            await this.core.alsoFor(opts.alsoFor),
        );
    }

    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(writer.encryptFile(place))`. */
    encryptFile(place: Place, opts: { alsoFor?: ClientRecipient[] } = {}): GroupFileSealer {
        const location = join(this.subject, place);
        const api = this.core.api;
        if (this.groupPubKey !== undefined) {
            if (opts.alsoFor?.length)
                throw new TypeError("an anonymous writer has no further recipients");
            return api.sealFileAnonymously({
                groupId: this.groupId,
                groupPubKey: this.groupPubKey,
                location,
            });
        }
        return sealGroupFile(
            api,
            this.core
                .alsoFor(opts.alsoFor)
                .then((options) =>
                    api.beginFileEncryptionAsOutsider(
                        this.core.contextId,
                        this.groupId,
                        location,
                        options,
                    ),
                ),
        );
    }
}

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

    state(): Promise<SpaceState> {
        return this.core.api.getSpace(this.spaceId);
    }
    /** Every change of the recipients and the key, verified from the creation; each entry gives what it changed. */
    log(query: PagingQuery): Promise<PagingList<SpaceLogEntry>> {
        return this.core.api.getSpaceLog(this.spaceId, query);
    }
    async encrypt(place: P, data: Uint8Array): Promise<Uint8Array> {
        return this.core.api.encryptInSpace(this.spaceId, this.at(place), data);
    }
    /** Check `origin.authorAccess`: the key alone does not say the author still had access. */
    async decrypt(place: P, envelope: Uint8Array, opts: DecryptOptions): Promise<DecryptedSpaceEnvelope> {
        return this.core.api.decryptInSpace(this.spaceId, this.at(place), envelope, opts);
    }
    async decryptMany(
        items: ReadonlyArray<{ place: P; envelope: Uint8Array; options: DecryptOptions }>,
    ): Promise<SpaceDecryptOutcome[]> {
        return this.core.api.decryptManyInSpace(
            this.spaceId,
            items.map((item) => ({ location: this.at(item.place), envelope: item.envelope, options: item.options })),
        );
    }
    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(space.encryptFile(place))`. */
    encryptFile(place: P): GroupFileSealer {
        return sealGroupFile(this.core.api, this.core.api.beginFileEncryptionInSpace(this.spaceId, this.at(place)));
    }
    async openFile(place: P, envelope: Uint8Array, opts: DecryptOptions & FileRange): Promise<GroupFileReader> {
        const api = this.core.api;
        return openGroupFile(api, await api.beginFileDecryptionInSpace(this.spaceId, this.at(place), envelope, opts), opts);
    }
    async encryptSequence(place: P, opts: { checkpointEvery?: number } = {}): Promise<SequenceEncryptor> {
        const api = this.core.api;
        const handle = await api.beginSequenceInSpace(this.spaceId, this.at(place), opts.checkpointEvery);
        return new SequenceEncryptor(api, handle, await closeOnError(api, handle, () => api.getSequenceHeader(handle)));
    }
    async decryptSequence(
        place: P,
        header: Uint8Array,
        opts: DecryptOptions & { resumeFrom?: Uint8Array },
    ): Promise<SequenceDecryptor> {
        const api = this.core.api;
        const handle = await api.openSequenceInSpace(this.spaceId, this.at(place), header, opts, opts.resumeFrom);
        const [from, origin] = await closeOnError(api, handle, () =>
            Promise.all([resumedAt(api, opts.resumeFrom), api.getSpaceSequenceOrigin(handle)]),
        );
        return new SequenceDecryptor(api, handle, from, origin);
    }

    // ── recipients: managers only ──
    /** One wrap of the current key each; they read the earlier versions down the key ladder. */
    async addRecipients(recipients: ClientSpaceRecipient[]): Promise<void> {
        return this.core.api.addSpaceRecipients(this.spaceId, await spaceRecipients(this.core, recipients));
    }
    /** Makes a new key the removed do not get. @returns the new key version */
    async removeRecipients(
        recipients: Array<{ subject: Subject } | { group: string } | { userId: string }>,
    ): Promise<number> {
        return this.core.api.removeSpaceRecipients(
            this.spaceId,
            await Promise.all(
                recipients.map(async (r) => ("subject" in r ? { group: await this.core.groupIdOf(r.subject) } : r)),
            ),
        );
    }
    rotateKey(): Promise<number> {
        return this.core.api.rotateSpaceKey(this.spaceId);
    }
    /**
     * Calls back when this Space changes or is deleted (`event.data.changeKind`
     * says which). The event is a hint from the Bridge; `state()` after it reads
     * and verifies. @returns a function that stops listening
     */
    async onChange(callback: (event: GenericEvent<SpaceChangedEventData>) => void): Promise<() => Promise<void>> {
        const events = await this.core.eventManager();
        const ids = await events.subscribe(
            ([GroupEventType.SPACE_UPDATE, GroupEventType.SPACE_DELETE] as const).map((type) =>
                createGroupSubscription({
                    type,
                    selector: GroupEventSelectorType.SPACE_ID,
                    id: this.spaceId,
                    callbacks: [callback],
                }),
            ),
        );
        return () => events.unsubscribe(ids);
    }
    /**
     * The Bridge's word, unsigned. `SPACE_VERSION_MISMATCH` when the Space moved: read `state()` and retry.
     * @param {Uint8Array} meta at most 64 KiB of content
     * @param {number} version the version it replaces
     * @returns {Promise<void>} resolves once it is written
     */
    updatePublicMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateSpacePublicMeta(this.spaceId, meta, version);
    }
    /**
     * Any recipient holding the key may write it (signed by them). `SPACE_VERSION_MISMATCH` when the Space moved: read `state()` and retry.
     * @param {Uint8Array} meta at most 64 KiB of content
     * @param {number} version the version it replaces
     * @returns {Promise<void>} resolves once it is written
     */
    updatePrivateMeta(meta: Uint8Array, version: number): Promise<void> {
        return this.core.api.updateSpacePrivateMeta(this.spaceId, meta, version);
    }
    delete(): Promise<void> {
        return this.core.api.deleteSpace(this.spaceId);
    }
}

async function spaceRecipients(core: Core, recipients: ClientSpaceRecipient[]) {
    return Promise.all(recipients.map(async (r) => ({ ...(await core.recipient(r)), role: r.role })));
}

/** The Groups and Spaces of one Context, addressed by subject. From `connection.groups(contextId)`. */
export class GroupClient {
    private readonly core: Core;

    constructor(api: GroupApi, contextId: string, events?: () => Promise<EventManager>) {
        this.core = new Core(api, contextId, events);
    }

    /** The ID of the Group `subject` names. */
    groupIdOf(subject: Subject): Promise<string> {
        return this.core.groupIdOf(subject);
    }

    private async make(
        subject: Subject | undefined,
        members: GroupMemberToAdd[],
        rules: GroupRulesUpdate | undefined,
        opts: CreateOptions,
    ): Promise<string> {
        const users: UserWithPubKey[] = [];
        const managers: UserWithPubKey[] = [];
        for (const member of members) {
            if (member.role !== "user" && member.role !== "manager") {
                throw new TypeError('a member\'s role is "user" or "manager"');
            }
            (member.role === "manager" ? managers : users).push(member.user);
        }
        try {
            return await this.core.api.createGroup(
                this.core.contextId,
                users,
                managers,
                opts.publicMeta ?? EMPTY,
                opts.privateMeta ?? EMPTY,
                rules,
                {
                    idSeed: subject && (await this.core.api.encodePath(subject)),
                    visibleTo: opts.visibleTo ?? "members",
                },
            );
        } catch (e) {
            if (isDuplicate(e)) {
                // The subject has a Group already. If you did not make it, someone else did.
                throw new GroupClientError(
                    GroupErrorCode.GROUP_ALREADY_EXISTS,
                    "a Group already exists under this subject",
                );
            }
            throw e;
        }
    }

    /**
     * Creates the Group of the entity `subject` names. Call it once per entity.
     * Store `group.createdBy` with your record and open the Group with it:
     *
     * ```ts
     * const chat = await groups.create(["chat-app", "chat", id(chatId)], members);
     * await db.chats.insert({ chatId, createdBy: chat.createdBy });
     * // later, on any device:
     * const same = await groups.open(["chat-app", "chat", id(row.chatId)], { createdBy: row.createdBy });
     * ```
     *
     * Whoever knew the subject before this call could have created a Group
     * under it first; `create` then fails with `GROUP_ALREADY_EXISTS`, and
     * `open` with someone else's creator fails with `GROUP_WRONG_CREATOR`.
     *
     * Rules that freeze the roster (`addMembers`, `removeMembers`,
     * `changeRoles` and `changeRules` all `"nobody"`) with plain users among
     * `members` are refused with a `TypeError`: such a Group could not be
     * opened. Use {@link createImmutable}.
     */
    async create(subject: Subject, members: GroupMemberToAdd[], opts: CreateOptions = {}): Promise<Group> {
        const rules = rulesOf(opts.rules);
        if (isImmutable(rules) && members.some((m) => m.role !== "manager")) {
            throw new TypeError("a frozen roster with plain users opens nowhere: use createImmutable");
        }
        return this.created(await this.make(subject, members, rules, opts), subject);
    }

    /** A Group just made: its creator read back from the verified state. */
    private async created<P>(groupId: string, subject: Subject | undefined): Promise<Group<P>> {
        const state = verified(await this.core.api.getGroup(groupId));
        return new Group<P>(this.core, groupId, subject, state.creator);
    }

    private async check(item: OpenItem, state: GroupState): Promise<void> {
        // The core hands back what the Bridge served when it does not verify: its roster and rules are nobody's word.
        verified(state);
        if (item.immutableMembers && item.createdBy !== undefined) {
            throw new TypeError("immutableMembers stands alone: not with createdBy");
        }
        if (state.contextId !== this.core.contextId) {
            throw new TypeError("a Group of another Context");
        }
        if (item.immutableMembers) {
            const held = [...state.managers].sort().join("\0");
            const expected = [...new Set(item.immutableMembers)].sort().join("\0");
            if (!isImmutable(state.rules) || state.users.length > 0 || held !== expected) {
                throw new GroupClientError(
                    GroupErrorCode.GROUP_MEMBERSHIP_MISMATCH,
                    "not the immutable Group of exactly the expected users",
                );
            }
            return;
        }
        if (isImmutable(state.rules)) {
            // Anyone can make an immutable Group under a subject they chose; it opens only for someone who names its members.
            throw new GroupClientError(
                GroupErrorCode.GROUP_MEMBERSHIP_MISMATCH,
                "an immutable Group: open it with immutableMembers",
            );
        }
        if (typeof item.createdBy !== "string" || item.createdBy.length === 0) {
            throw new TypeError(
                "open names the user who created the Group (createdBy), or its immutableMembers",
            );
        }
        if (state.creator !== item.createdBy) {
            // statusCode is 0 (checked above), so `creator` is held to the latest signed statement: the rules every
            // statement signs name the creator, and the Bridge cannot change it without breaking the chain.
            throw new GroupClientError(GroupErrorCode.GROUP_WRONG_CREATOR, `the Group was created by ${state.creator}`);
        }
    }

    /**
     * Opens and verifies the Group of `subject`.
     *
     * A Group made by `createImmutable` opens only with `immutableMembers`, and then
     * only when it holds exactly those users; without the option it is refused
     * (`GROUP_MEMBERSHIP_MISMATCH`), so forgetting it cannot open someone
     * else's roster.
     */
    async open(subject: Subject, opts: OpenOptions): Promise<Group> {
        if (opts?.createdBy !== undefined && opts.immutableMembers !== undefined) {
            throw new TypeError("open checks the creator or the immutable roster, not both");
        }
        const groupId = await this.core.groupIdOf(subject);
        const state = await this.core.api.getGroup(groupId);
        await this.check({ subject, ...opts } as OpenItem, state);
        return new Group(this.core, groupId, subject, state.creator);
    }

    /**
     * Creates a Group under a subject you chose, with exactly `users` (all of
     * them managers: nobody is more than another) and a roster, roles and
     * rules that can never change. Members can still rotate the key.
     */
    async createImmutable(subject: Subject, users: UserWithPubKey[], opts: Omit<CreateOptions, "rules"> = {}): Promise<Group> {
        const members = users.map((user) => ({ user, role: "manager" as const }));
        return this.created(await this.make(subject, members, IMMUTABLE, opts), subject);
    }

    /**
     * Opens many Groups with one read of their states. One result per item,
     * in order; a Group that failed reports its own code, and an item with
     * `immutableMembers` next to `createdBy` fails on its own.
     */
    async openMany(items: OpenItem[]): Promise<OpenOutcome[]> {
        const groupIds = await Promise.all(
            items.map((item) => this.core.groupIdOf(item.subject)),
        );
        const states = await this.core.api.getGroups(groupIds);
        return Promise.all(
            items.map(async (item, i): Promise<OpenOutcome> => {
                const state = states[i];
                if (!state) return { ok: false, code: -1 };
                if (!("group" in state)) return { ok: false, code: state.code };
                try {
                    await this.check(item, state.group);
                    return {
                        ok: true,
                        group: new Group(this.core, groupIds[i], item.subject, state.group.creator),
                    };
                } catch (e) {
                    return { ok: false, code: codeOf(e) };
                }
            }),
        );
    }

    /**
     * Creates a Group that belongs to no entity, under a random ID
     * (`group.groupId`), which your app stores. Whoever tells a device which ID
     * to open chooses the Group it encrypts for: when the Group has an entity
     * after all, use {@link create} with its subject.
     */
    async createUnbound(
        members: GroupMemberToAdd[],
        opts: CreateOptions = {},
    ): Promise<Group<LocationOrNone>> {
        return this.created<LocationOrNone>(
            await this.make(undefined, members, rulesOf(opts.rules), opts),
            undefined,
        );
    }

    /** Opens a Group by its ID, as it is. No check of who created it or which entity it serves. */
    async openUnbound(groupId: string): Promise<Group<LocationOrNone>> {
        const state = verified(await this.core.api.getGroup(groupId));
        if (state.contextId !== this.core.contextId) {
            throw new TypeError("a Group of another Context");
        }
        return new Group<LocationOrNone>(this.core, groupId, undefined, state.creator);
    }

    // ── Spaces ──

    /** Creates the Space of an entity. Call it once; store `space.createdBy` and open with it. */
    async createSpace(
        subject: Subject,
        recipients: ClientSpaceRecipient[],
        opts: { publicMeta?: Uint8Array; privateMeta?: Uint8Array } = {},
    ): Promise<Space> {
        try {
            const spaceId = await this.core.api.createSpace(
                this.core.contextId,
                await spaceRecipients(this.core, recipients),
                opts.publicMeta ?? EMPTY,
                opts.privateMeta ?? EMPTY,
                await this.core.api.encodePath(subject),
            );
            return new Space(
                this.core,
                spaceId,
                subject,
                (await this.core.api.getSpace(spaceId)).createdBy,
            );
        } catch (e) {
            if (isDuplicate(e)) {
                throw new GroupClientError(
                    GroupErrorCode.GROUP_ALREADY_EXISTS,
                    "a Space already exists under this subject",
                );
            }
            throw e;
        }
    }

    /** Opens the Space of `subject`, refusing one that `createdBy` did not create (`GROUP_WRONG_CREATOR`). */
    async openSpace(subject: Subject, opts: { createdBy: string }): Promise<Space> {
        if (typeof opts?.createdBy !== "string" || opts.createdBy.length === 0) {
            throw new TypeError("openSpace names the user who created the Space (createdBy)");
        }
        const spaceId = await this.core.api.deriveSpaceId(
            this.core.contextId,
            await this.core.api.encodePath(subject),
        );
        const state = await this.core.api.getSpace(spaceId);
        if (state.createdBy !== opts.createdBy) {
            throw new GroupClientError(
                GroupErrorCode.GROUP_WRONG_CREATOR,
                `the Space was created by ${state.createdBy}`,
            );
        }
        return new Space(this.core, spaceId, subject, state.createdBy);
    }

    async createUnboundSpace(
        recipients: ClientSpaceRecipient[],
        opts: { publicMeta?: Uint8Array; privateMeta?: Uint8Array } = {},
    ): Promise<Space<LocationOrNone>> {
        const spaceId = await this.core.api.createSpace(
            this.core.contextId,
            await spaceRecipients(this.core, recipients),
            opts.publicMeta ?? EMPTY,
            opts.privateMeta ?? EMPTY,
        );
        return new Space<LocationOrNone>(
            this.core,
            spaceId,
            undefined,
            (await this.core.api.getSpace(spaceId)).createdBy,
        );
    }

    async openUnboundSpace(spaceId: string): Promise<Space<LocationOrNone>> {
        const state = await this.core.api.getSpace(spaceId);
        if (state.contextId !== this.core.contextId) {
            throw new TypeError("a Space of another Context");
        }
        return new Space<LocationOrNone>(this.core, spaceId, undefined, state.createdBy);
    }

    // ── from outside a Group ──

    /**
     * For an account that is not in the Group: a writer that signs as the
     * caller. The Group is named with its creator - anyone who knows a subject
     * can make a Group under it first, and you would write to theirs.
     */
    async openAsOutsider(group: GroupBySubject): Promise<GroupOutsider> {
        return new GroupOutsider(this.core, await this.core.groupOfSubject(group), group.subject);
    }

    /**
     * The verified key of a Group, to publish for writers with no account
     * ({@link anonymousWriter}). A non-member may call it when the Group is
     * visible to the Context.
     */
    async publicKeyOf(group: GroupBySubject): Promise<GroupPublicKey> {
        return this.core.api.getGroupPublicKey(this.core.contextId, await this.core.groupOfSubject(group));
    }

    /**
     * A writer with no account, from a key the Group published. Makes no
     * request; its envelopes are unsigned and read with `decryptAnonymous`.
     *
     * Only for a Group whose ID follows from its subject. A Group with an ID
     * of its own gets no anonymous writer here: use
     * `GroupApi.encryptAnonymously` with its ID and key.
     *
     * @param subject the subject of the Group the key belongs to; a key of
     *   another Group fails with `ENVELOPE_WRONG_GROUP`
     * @param key the key the Group published, from {@link publicKeyOf}
     */
    async anonymousWriter(subject: Subject, key: GroupPublicKey): Promise<GroupOutsider> {
        if ((await this.core.groupIdOf(subject)) !== key.groupId) {
            throw new GroupClientError(GroupErrorCode.ENVELOPE_WRONG_GROUP, "the key is not of the Group of this subject");
        }
        return new GroupOutsider(this.core, key.groupId, subject, key.pubKey);
    }

    private async requireHome(author: GroupBySubject, envelope: Uint8Array): Promise<void> {
        // The author's Group, checked against its creator: otherwise "a member of the Group under this subject"
        // could be a member of a Group someone else put there.
        const homeId = await this.core.groupOfSubject(author);
        // The envelope says which Group it was written in; where it was found says which Group that should be.
        if ((await this.core.api.peekEnvelope(envelope)).groupId !== homeId) {
            throw new GroupClientError(
                GroupErrorCode.ENVELOPE_WRONG_GROUP,
                "not written in the Group of the author's subject",
            );
        }
    }

    /**
     * Reads what was written in another Group and shared with you through
     * `alsoFor`. `author` names that Group by its subject and the user who
     * created it, checked against its signed history. The value sits at
     * `author.subject + place` and must say it was written in that Group;
     * `senderIsMember` in the result is then about that Group.
     */
    async decryptShared(
        author: GroupBySubject,
        place: Place,
        envelope: Uint8Array,
        opts: SharedDecryptOptions,
    ): Promise<DecryptedSharedEnvelope> {
        await this.requireHome(author, envelope);
        return this.core.api.decryptShared(
            this.core.contextId,
            join(author.subject, place),
            envelope,
            opts,
        );
    }

    /** {@link decryptShared} for a file. */
    async openSharedFile(
        author: GroupBySubject,
        place: Place,
        envelope: Uint8Array,
        opts: SharedDecryptOptions & FileRange,
    ): Promise<GroupFileReader> {
        await this.requireHome(author, envelope);
        return this.core.api.openSharedFile(
            this.core.contextId,
            join(author.subject, place),
            envelope,
            opts,
        );
    }
}
