/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

// Shared by the Group client classes; not exported from the package.
import type { EventManager } from "../../events/EventManager.js";
import { createGroupSubscription, type GenericEvent } from "../../events/subscriptions.js";
import type { GroupApi } from "../GroupApi.js";
import { NO_LOCATION, type Location, type LocationOrNone } from "../groupPaths.js";
import { GroupErrorCode } from "../../native/NativeErrorCodes.js";
import {
    GroupEventSelectorType,
    GroupEventType,
    type Group as GroupState,
    type GroupRules,
    type GroupRulesUpdate,
    type ServedRules,
    type UserWithPubKey,
} from "../../Types.js";
import { GroupClientError } from "./GroupClientError.js";
import type {
    Subject,
    Place,
    GroupBySubject,
    ClientRecipient,
    ClientSpaceRecipient,
    RulesPreset,
    CreateOptions,
} from "./types.js";

/** Throws when the core could not verify the Group: its roster and rules would be the Bridge's word alone. */
export function verified(state: GroupState): GroupState {
    if (state.error) {
        throw new GroupClientError(
            state.error.code,
            "the Group did not verify; its roster and rules are not shown",
        );
    }
    return state;
}

export const PRESETS: Record<RulesPreset, GroupRulesUpdate | undefined> = {
    team: undefined,
    open: { addMembers: "members" },
};

/** Nobody adds or removes members, changes roles or changes the rules: the core's immutable preset. */
export const IMMUTABLE: GroupRulesUpdate = {
    addMembers: "nobody",
    removeMembers: "nobody",
    changeRoles: "nobody",
    changeRules: "nobody",
};

export function rulesOf(rules: CreateOptions["rules"]): GroupRulesUpdate | undefined {
    if (typeof rules !== "string") return rules;
    if (!Object.prototype.hasOwnProperty.call(PRESETS, rules))
        throw new TypeError(`no rules preset "${rules}"`);
    return PRESETS[rules];
}

export const EMPTY = new Uint8Array(0);

export function join(subject: Subject | undefined, place: LocationOrNone | Place): LocationOrNone {
    if (subject === undefined) {
        // No entity: a full location, or NO_LOCATION said out loud.
        return place as LocationOrNone;
    }
    if (place === NO_LOCATION || !Array.isArray(place) || place.length === 0) {
        throw new TypeError("a place under a subject needs at least one segment");
    }
    return [...subject, ...(place as Place)] as unknown as Location;
}

/**
 * Subscribes `callback` to the update and the delete events of one Group or Space; a deletion arrives with
 * `changeKind: "deleted"`, so one `switch` covers both.
 * @param {Core} core the client's core
 * @param {Array} types the update and the delete event type
 * @param {GroupEventSelectorType} selector `GROUP_ID` or `SPACE_ID`
 * @param {string} id the Group's or Space's ID
 * @param {Function} callback called with each change
 * @returns {Promise<Function>} a function that ends the subscription
 */
export async function onChangeOrDelete<C>(
    core: Core,
    types: [update: GroupEventType, remove: GroupEventType],
    selector: GroupEventSelectorType,
    id: string,
    callback: (event: GenericEvent<C>) => void,
): Promise<() => Promise<void>> {
    const [update, remove] = types;
    const events = await core.eventManager();
    const deleted = (event: GenericEvent<object>) =>
        callback({ ...event, data: { ...event.data, changeKind: "deleted" } } as GenericEvent<C>);
    const ids = await events.subscribe([
        createGroupSubscription({ type: update, selector, id, callbacks: [callback as never] }),
        createGroupSubscription({ type: remove, selector, id, callbacks: [deleted] }),
    ]);
    return () => events.unsubscribe(ids);
}

export function isImmutable(rules: Partial<ServedRules<GroupRules>> | undefined): boolean {
    return (Object.keys(IMMUTABLE) as Array<keyof GroupRules>).every(
        (rule) => rules?.[rule] === "nobody",
    );
}

export function isDuplicate(e: unknown): boolean {
    const error = e as { name?: string; code?: number };
    return (
        error?.name === "DuplicateResourceIdException" ||
        (typeof error?.code === "number" &&
            (error.code & 0xffff) === (GroupErrorCode.DUPLICATE_RESOURCE_ID & 0xffff))
    );
}

// How many items the mark a reader resumed from covers. openSequence verified it, so its wire count is the author's.
export async function resumedAt(api: GroupApi, resumeFrom?: Uint8Array): Promise<number> {
    return resumeFrom ? (await api.peekSequenceItem(resumeFrom)).index : 0;
}

// Frees a sequence handle when the step that follows its opening fails.
export async function closeOnError<T>(
    api: GroupApi,
    handle: number,
    step: () => Promise<T>,
): Promise<T> {
    try {
        return await step();
    } catch (e) {
        await api.closeSequence(handle).catch(() => {});
        throw e;
    }
}

export function codeOf(e: unknown): number {
    const code = (e as { code?: unknown })?.code;
    return typeof code === "number" && code !== 0 ? code : -1;
}

/** Shared by Group, GroupOutsider, Space and GroupClient: the api, the Context, and how a subject becomes an ID. */
export class Core {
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
                "this GroupClient was made without an event manager; use connection.createGroupClient()",
            );
        }
        return this.events();
    }

    /** The ID of the Group of `subject`, once its verified creator (the signer of its first statement) is `createdBy`. */
    async groupOfSubject(named: GroupBySubject): Promise<string> {
        if (typeof named.createdBy !== "string" || named.createdBy.length === 0) {
            throw new TypeError(
                "a Group named by its subject is named with the user who created it",
            );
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

    async recipient(
        recipient: ClientRecipient,
    ): Promise<{ group: string } | { user: UserWithPubKey }> {
        if ("subject" in recipient) return { group: await this.groupOfSubject(recipient) };
        return "group" in recipient ? { group: recipient.group } : { user: recipient.user };
    }

    async alsoFor(recipients?: ClientRecipient[]) {
        return { alsoFor: await Promise.all((recipients ?? []).map((r) => this.recipient(r))) };
    }
}

export async function spaceRecipients(core: Core, recipients: ClientSpaceRecipient[]) {
    return Promise.all(
        recipients.map(async (r) => ({ ...(await core.recipient(r)), role: r.role })),
    );
}
