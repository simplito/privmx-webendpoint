/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import type { EventManager } from "../../events/EventManager.js";
import type { GroupApi, SharedDecryptOptions } from "../GroupApi.js";
import { type FileRange, type GroupFileReader } from "../fileStreams.js";
import { type LocationOrNone } from "../groupPaths.js";
import { GroupErrorCode } from "../../native/NativeErrorCodes.js";
import {
    type DecryptedSharedEnvelope,
    type Group as GroupState,
    type GroupMemberToAdd,
    type GroupPublicKey,
    type GroupRulesUpdate,
    type SpaceRules,
    type UserWithPubKey,
} from "../../Types.js";
import { GroupClientError } from "./GroupClientError.js";
import type {
    Subject,
    Place,
    GroupBySubject,
    ClientSpaceRecipient,
    OpenOptions,
    OpenItem,
    OpenOutcome,
    CreateOptions,
} from "./types.js";
import {
    verified,
    IMMUTABLE,
    rulesOf,
    EMPTY,
    join,
    isImmutable,
    isDuplicate,
    codeOf,
    Core,
    spaceRecipients,
} from "./internal.js";
import { Group } from "./Group.js";
import { GroupOutsider } from "./GroupOutsider.js";
import { Space } from "./Space.js";

/**
 * The Groups and Spaces of one Context, addressed by subject. From
 * `connection.createGroupClient(contextId)`.
 *
 * Everything here is built on the public methods of {@link GroupApi} and adds
 * no cryptography. A Group is addressed by its **subject** - the path of the
 * entity it belongs to, `["chat-app", "chat", id(chatId)]` - and every value is
 * bound to `subject + place`. The Group's ID follows from the subject, so
 * nothing your server stores decides which Group a device encrypts for.
 *
 * Whoever knows a subject before its Group exists can create that Group first.
 * So every way to open a Group checks something:
 *
 * - `create` + `open(subject, { createdBy })` - the Group of an entity. `create`
 *   gives you `group.createdBy` to store with your record; `open` refuses a
 *   Group someone else created (`GROUP_WRONG_CREATOR`), and `create` refuses a
 *   subject that already has one (`GROUP_ALREADY_EXISTS`).
 * - `createImmutable` + `open(subject, { immutableMembers })` - a subject you
 *   chose and a fixed roster; opening checks that the Group holds exactly the
 *   users you expect.
 * - `createUnbound` + `openUnbound` - no entity at all. The ID is trusted.
 *
 * Never "open it, and create it if it is not there": that is how a Group
 * someone else made under your subject gets used.
 */
export class GroupClient {
    private readonly core: Core;

    /** @internal Use `connection.createGroupClient(contextId)`. */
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
    async create(
        subject: Subject,
        members: GroupMemberToAdd[],
        opts: CreateOptions = {},
    ): Promise<Group> {
        const rules = rulesOf(opts.rules);
        if (isImmutable(rules) && members.some((m) => m.role !== "manager")) {
            throw new TypeError(
                "a frozen roster with plain users opens nowhere: use createImmutable",
            );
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
            // `error` is null (checked above), so `creator` is verified.
            throw new GroupClientError(
                GroupErrorCode.GROUP_WRONG_CREATOR,
                `the Group was created by ${state.creator}`,
            );
        }
    }

    /**
     * Opens and verifies the Group of `subject`.
     *
     * A Group made by `createImmutable` opens only with `immutableMembers`, and then
     * only when its verified roster is exactly those users, all managers, and the
     * Bridge serves its rules as immutable; without the option it is refused
     * (`GROUP_MEMBERSHIP_MISMATCH`), so forgetting it cannot open someone
     * else's roster. That holds at open time: the rules are the Bridge's, so a
     * member colluding with it could later relax them and add someone. Such an
     * addition is signed, in the log, and makes the next open fail.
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
     * them managers: nobody is more than another) and rules that let nobody add
     * or remove members, change roles or change the rules. Members can still
     * rotate the key. The roster is signed; the rules are kept and enforced by
     * the Bridge, so a member colluding with it could still relax them and add
     * someone (signed, and in the log). {@link open} with `immutableMembers`
     * checks the roster each time.
     */
    async createImmutable(
        subject: Subject,
        users: UserWithPubKey[],
        opts: Omit<CreateOptions, "rules"> = {},
    ): Promise<Group> {
        const members = users.map((user) => ({ user, role: "manager" as const }));
        return this.created(await this.make(subject, members, IMMUTABLE, opts), subject);
    }

    /**
     * Opens many Groups with one read of their states. One result per item,
     * in order; a Group that failed reports its own code, and an item with
     * `immutableMembers` next to `createdBy` fails on its own.
     */
    async openMany(items: OpenItem[]): Promise<OpenOutcome[]> {
        const groupIds = await Promise.all(items.map((item) => this.core.groupIdOf(item.subject)));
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
                    return { ok: false, code: codeOf(e), error: e };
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

    /**
     * Creates the Space of an entity. Call it once; store `space.createdBy` and open with it.
     * `opts.rules` sets the Space's rules; a rule left out takes its default.
     *
     * A recipient Group named by its subject is looked up by its public key: you must be its member, or it
     * was created with `visibleTo: "context"` (the default is `"members"`); otherwise the call fails.
     */
    async createSpace(
        subject: Subject,
        recipients: ClientSpaceRecipient[],
        opts: { publicMeta?: Uint8Array; privateMeta?: Uint8Array; rules?: Partial<SpaceRules> } = {},
    ): Promise<Space> {
        try {
            const spaceId = await this.core.api.createSpace(
                this.core.contextId,
                await spaceRecipients(this.core, recipients),
                opts.publicMeta ?? EMPTY,
                opts.privateMeta ?? EMPTY,
                await this.core.api.encodePath(subject),
                opts.rules,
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

    /** Creates a Space that belongs to no entity, under a random ID (`space.spaceId`) that your app stores. Prefer {@link createSpace} when the Space serves an entity. */
    async createUnboundSpace(
        recipients: ClientSpaceRecipient[],
        opts: { publicMeta?: Uint8Array; privateMeta?: Uint8Array; rules?: Partial<SpaceRules> } = {},
    ): Promise<Space<LocationOrNone>> {
        const spaceId = await this.core.api.createSpace(
            this.core.contextId,
            await spaceRecipients(this.core, recipients),
            opts.publicMeta ?? EMPTY,
            opts.privateMeta ?? EMPTY,
            undefined,
            opts.rules,
        );
        return new Space<LocationOrNone>(
            this.core,
            spaceId,
            undefined,
            (await this.core.api.getSpace(spaceId)).createdBy,
        );
    }

    /** Opens a Space by its ID, as it is. The ID is trusted: whoever tells a device which ID to open chooses the Space it encrypts for. */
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
     *
     * The Group is looked up by its public key, which a non-member sees only
     * when the Group was created with `visibleTo: "context"` (the default is
     * `"members"`); otherwise the call fails. The same holds for every Group
     * named by its subject in `alsoFor`.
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
        return this.core.api.getGroupPublicKey(
            this.core.contextId,
            await this.core.groupOfSubject(group),
        );
    }

    /**
     * A writer with no account, from a key the Group published. Makes no
     * request; its envelopes are unsigned and read with `decryptAnonymous`.
     *
     * Only for a Group whose ID follows from its subject. A Group with an ID
     * of its own gets no anonymous writer here: use
     * `GroupApi.encryptAnonymously` with its ID and key.
     *
     * It compares only `key.groupId` with the Group of `subject`, so it refuses
     * a key copied from another Group. It does not check `key.pubKey` or
     * `key.creator`: whoever writes the link chooses the key it carries, so
     * that link must reach the sender over a channel the team controls.
     *
     * @param subject the subject of the Group the key belongs to; a key whose
     *   `groupId` is of another Group fails with `ENVELOPE_WRONG_GROUP`
     * @param key the key the Group published, from {@link publicKeyOf}
     */
    async anonymousWriter(subject: Subject, key: GroupPublicKey): Promise<GroupOutsider> {
        if ((await this.core.groupIdOf(subject)) !== key.groupId) {
            throw new GroupClientError(
                GroupErrorCode.ENVELOPE_WRONG_GROUP,
                "the key is not of the Group of this subject",
            );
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
     *
     * The author's Group is looked up by its public key: you must be its
     * member, or it was created with `visibleTo: "context"` (the default is
     * `"members"`); otherwise the call fails before anything is read.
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

    /** {@link decryptShared} for a file. The author's Group must be visible to you, as there. */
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
