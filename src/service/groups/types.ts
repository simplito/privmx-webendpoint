/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

// Types the Group client takes and returns.
import {
    type GroupChangedEventData,
    type GroupDeletedEventData,
    type SpaceChangedEventData,
    type SpaceDeletedEventData,
    // oxlint-disable-next-line no-unused-vars -- referenced by {@link} in JSDoc
    type GroupRules,
    type GroupRulesUpdate,
    type SpaceRules,
    type SpaceGroupRole,
    type UserWithPubKey,
} from "../../Types.js";
import type { Location, PathSegment } from "../groupPaths.js";
import type { Group } from "./Group.js";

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

/**
 * What {@link Group.onChange} delivers: a change of the Group, or its deletion with `changeKind: "deleted"`,
 * so one `switch (event.data.changeKind)` covers both, as for a Space.
 */
export type GroupChange =
    | GroupChangedEventData
    | (GroupDeletedEventData & { changeKind: "deleted" });

/** What {@link Space.onChange} delivers, as {@link GroupChange} for a Group. */
export type SpaceChange =
    | SpaceChangedEventData
    | (SpaceDeletedEventData & { changeKind: "deleted" });

/** The path of the entity a Group or Space serves. */
export type Subject = Location;

/** A path under a subject: at least one segment, checked at runtime. */
export type Place = readonly PathSegment[];

/**
 * A Group named by its subject, with the user who created it. Naming it reads the Group's public key, which
 * the caller sees as its member, or as any user of the Context when the Group was created with
 * `visibleTo: "context"` (the default is `"members"`); otherwise the call that names it fails.
 */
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

/** A recipient of a Space, with its role. Only a Group inherits roles ({@link SpaceGroupRole}). */
export type ClientSpaceRecipient =
    | ((GroupBySubject | { group: string }) & { role: SpaceGroupRole })
    | { user: UserWithPubKey; role: "user" | "manager" };

/**
 * How {@link GroupClient.open} checks the Group: by its creator, or by its frozen roster. One of the two is
 * required, so a Group someone else made under your subject is never opened by an unchecked call.
 */
export type OpenOptions =
    | {
          /**
           * The user who created the Group: `group.createdBy` from {@link GroupClient.create}, stored with your
           * record. The Group's first statement is signed by who created it (the verified `creator`); someone
           * else's fails with `GROUP_WRONG_CREATOR`.
           */
          createdBy: string;
          immutableMembers?: undefined;
      }
    | {
          /**
           * For a Group made with `createImmutable`: the users its verified roster must hold, exactly, at
           * open time. Anything else fails with `GROUP_MEMBERSHIP_MISMATCH`.
           */
          immutableMembers: string[];
          createdBy?: undefined;
      };

/** One Group to open with {@link GroupClient.openMany}: its subject, and the check {@link OpenOptions} names. */
export type OpenItem = { subject: Subject } & OpenOptions;

/**
 * One result of {@link GroupClient.openMany}. On failure, `code` is the error code (a `GroupErrorCode`, or -1 when
 * the error had none, such as a `TypeError` for an item without `createdBy` or `immutableMembers`), and `error` is
 * the error itself when there was one.
 */
export type OpenOutcome = { ok: true; group: Group } | { ok: false; code: number; error?: unknown };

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

/** Options of {@link GroupClient.createSpace} and {@link GroupClient.createUnboundSpace}; a rule left out takes its default. */
export interface SpaceCreateOptions {
    publicMeta?: Uint8Array;
    privateMeta?: Uint8Array;
    rules?: Partial<SpaceRules>;
}
