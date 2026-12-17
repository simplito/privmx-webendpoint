/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { GroupClient } from "./groups/GroupClient.js";
import { BaseApi } from "./BaseApi.js";
import { ConnectionNative } from "../native/ConnectionNative.js";
import {
    PagingQuery,
    PagingList,
    Context,
    UserInfo,
    ConnectionEventType,
    ConnectionEventSelectorType,
    GroupEventSelectorType,
    UserWithPubKey,
} from "../Types.js";
import { BaseNative } from "../native/BaseNative.js";
import { UserVerifierInterface } from "./UserVerifierInterface.js";
import type { PinStore } from "./PinStore.js";
import type { ThreadApi } from "./ThreadApi.js";
import type { StoreApi } from "./StoreApi.js";
import type { InboxApi } from "./InboxApi.js";
import type { KvdbApi } from "./KvdbApi.js";
import type { SearchApi } from "./SearchApi.js";
import type { EventApi } from "./EventApi.js";
import type { StreamApi } from "./StreamApi.js";
import type { GroupApi } from "./GroupApi.js";
import { EventManager, connectionStatusSubscriber } from "../events/EventManager.js";
import type { EventLoop } from "../events/EventLoop.js";

/**
 * Per-connection services injected by {@link EndpointFactory} at construction,
 * so {@link Connection} need not import the factory (breaking the cycle). Each
 * `createXApi` resolves the connection's cached API instance; `getEventLoop`
 * returns the shared application-wide event loop.
 * @internal
 */
export interface ConnectionServices {
    createThreadApi(connection: Connection): Promise<ThreadApi>;
    createStoreApi(connection: Connection): Promise<StoreApi>;
    createInboxApi(connection: Connection): Promise<InboxApi>;
    createKvdbApi(connection: Connection): Promise<KvdbApi>;
    createSearchApi(connection: Connection): Promise<SearchApi>;
    createEventApi(connection: Connection): Promise<EventApi>;
    createStreamApi(connection: Connection): Promise<StreamApi>;
    createGroupApi(connection: Connection): Promise<GroupApi>;
    getEventLoop(): Promise<EventLoop>;
}

/**
 * An authenticated session with a PrivMX Bridge server. All other APIs
 * (ThreadApi, StoreApi, InboxApi, …) operate within a Connection and share its
 * lifetime.
 *
 * Obtain an instance via {@link EndpointFactory.connect} (full, key-based
 * session) or {@link EndpointFactory.connectPublic} (guest session for sending
 * Inbox entries) - do not construct it directly.
 *
 * ## Workflow
 * {@link EndpointFactory.setup} → {@link EndpointFactory.connect} →
 * `EndpointFactory.createThreadApi(connection)` / `createStoreApi` / … →
 * application work → {@link disconnect}.
 *
 * {@link disconnect} invalidates every API created from this connection: any
 * later call on them throws an `Error`. All methods of this class also reject
 * with `NativeError` on server or protocol failures.
 */
export class Connection extends BaseApi {
    private apisRefs: { [apiId: string]: { _apiServicePtr: number } } = {};
    private nativeApisDeps: { [apiId: string]: BaseNative } = {};
    private jsApiInstances: { [apiId: string]: BaseApi } = {};

    private eventManager?: Promise<EventManager>;

    /**
     * Used by the IoC factories to register a freshly built API's
     * native pointer for teardown on disconnect - not part of the public API.
     * //doc-gen:ignore
     * @internal
     */
    registerApi(id: string, ptr: number, native: BaseNative, jsApi?: BaseApi): void {
        this.apisRefs[id] = { _apiServicePtr: ptr };
        this.nativeApisDeps[id] = native;
        if (jsApi) this.jsApiInstances[id] = jsApi;
    }

    /**
     * Guards against double-registering an API on one connection - not
     * part of the public API.
     * //doc-gen:ignore
     * @internal
     */
    hasApi(id: string): boolean {
        return id in this.apisRefs;
    }

    /**
     * Created by {@link EndpointFactory.connect} /
     * {@link EndpointFactory.connectPublic} - never constructed by SDK users.
     * @internal
     */
    constructor(
        private native: ConnectionNative,
        ptr: number,
        private services: ConnectionServices,
    ) {
        super(ptr);
    }

    /**
     * Returns the numeric identifier of this connection inside the WASM core.
     *
     * The ID is assigned locally when the connection is established - no server
     * round-trip happens here.
     *
     * Use it to correlate connection-scoped events (`Event.connectionId`) with
     * the connection that produced them when the application holds several
     * connections at once.
     *
     * @returns {number} connection ID matching the `connectionId` field of
     *   events delivered through {@link EventQueue.waitEvent}
     */
    async getConnectionId(): Promise<number> {
        return this.native.getConnectionId(this.servicePtr, []);
    }

    /**
     * Lists the Contexts (application workspaces created in the PrivMX Bridge
     * admin panel) that the connected user is a member of.
     *
     * Fetches the list from the Bridge; Context metadata is server-side
     * administrative data, so no decryption is involved.
     *
     * A Context ID is the entry point for all content APIs - e.g.
     * `ThreadApi.createThread(contextId, …)` or `StoreApi.listStores(contextId, …)` -
     * so this is typically one of the first calls after {@link EndpointFactory.connect}.
     *
     * @param {PagingQuery} pagingQuery pagination and sorting; start with
     *   `{ skip: 0, limit: 100, sortOrder: "desc" }` and page using `skip`
     *   or `lastId`
     * @returns {PagingList<Context>} one page of Contexts plus `totalAvailable`;
     *   use `Context.contextId` in subsequent API calls
     */
    async listContexts(pagingQuery: PagingQuery): Promise<PagingList<Context>> {
        return this.native.listContexts(this.servicePtr, [pagingQuery]);
    }

    /**
     * Lists the users registered in the given Context together with their
     * public keys.
     *
     * Fetches the membership list from the Bridge - user IDs and public keys
     * are not secret, the server stores them in plaintext.
     *
     * Use it to build the `users`/`managers` arrays (`UserWithPubKey[]`)
     * required when creating or updating containers such as Threads, Stores,
     * Inboxes and KVDBs.
     *
     * @param {string} contextId Context to enumerate, from
     *   `Context.contextId` returned by {@link listContexts}
     * @param {PagingQuery} pagingQuery pagination and sorting of the user list
     * @returns {PagingList<UserInfo>} one page of users; each entry carries
     *   `user.userId` and `user.pubKey` ready to be used in container ACLs
     */
    async listContextUsers(
        contextId: string,
        pagingQuery: PagingQuery,
    ): Promise<PagingList<UserInfo>> {
        return this.native.listContextUsers(this.servicePtr, [contextId, pagingQuery]);
    }

    /**
     * Subscribes this connection to Context-level events matching the given
     * subscription queries.
     *
     * Registers the subscriptions on the Bridge over the connection's event
     * channel; matching events are then pushed by the server and surface
     * through {@link EventQueue.waitEvent}.
     *
     * Required order: {@link buildSubscriptionQuery} (one query per
     * event-type/selector pair) → `subscribeFor(queries)` → consume events from
     * the {@link EventQueue} → {@link unsubscribeFrom} when no longer needed.
     *
     * @param {string[]} subscriptionQueries query strings produced by
     *   {@link buildSubscriptionQuery}; hand-written strings are not supported
     * @returns {string[]} subscription IDs, index-aligned with
     *   `subscriptionQueries` - keep them to {@link unsubscribeFrom} later
     */
    async subscribeFor(subscriptionQueries: string[]): Promise<string[]> {
        return this.native.subscribeFor(this.servicePtr, [subscriptionQueries]);
    }

    /**
     * Cancels event subscriptions previously created on this connection, so
     * the server stops pushing the matching events.
     *
     * Subscriptions also end implicitly with {@link disconnect}; call this only
     * to stop receiving a subset of events while keeping the connection alive.
     *
     * @param {string[]} subscriptionIds IDs returned by {@link subscribeFor};
     *   unknown IDs cause a `NativeError` rejection
     * @returns {Promise<void>} resolves when all listed subscriptions have been cancelled
     */
    async unsubscribeFrom(subscriptionIds: string[]): Promise<void> {
        return this.native.unsubscribeFrom(this.servicePtr, [subscriptionIds]);
    }

    /**
     * Builds a subscription-query string describing one class of Context
     * events (e.g. "all custom Context events in Context X").
     *
     * The query is assembled locally by the WASM core in the server's expected
     * format - nothing is sent yet; pass the result to {@link subscribeFor} to
     * activate it.
     *
     * @param {ConnectionEventType} eventType which Context event class to listen for
     * @param {ConnectionEventSelectorType} selectorType what `selectorId` refers to
     *   (e.g. a whole Context), narrowing the event scope
     * @param {string} selectorId ID of the selected scope - for a Context
     *   selector this is `Context.contextId` from {@link listContexts}
     * @returns {string} query string consumed by {@link subscribeFor}
     */
    async buildSubscriptionQuery(
        eventType: ConnectionEventType,
        selectorType: ConnectionEventSelectorType,
        selectorId: string,
    ): Promise<string> {
        return this.native.buildSubscriptionQuery(this.servicePtr, [
            eventType,
            selectorType,
            selectorId,
        ]);
    }

    /**
     * Looks up Context users by id and returns them with their public keys.
     *
     * `Thread.users`, `Store.users` and the rest are lists of ids, while
     * `update*` and `rotate*Keys` want `UserWithPubKey`. This does the lookup
     * and the paging, so you stop writing that loop.
     *
     * Order follows `userIds`, so the result lines up with what you asked for.
     * A missing id throws rather than dropping out of the list: a silently
     * shorter roster would revoke somebody by accident.
     *
     * @param {string} contextId ID of the Context to look in
     * @param {string[]} [userIds] ids to resolve; omit to get everyone in the
     *   Context
     * @returns {Promise<UserWithPubKey[]>} the users, with their public keys
     * @throws {Error} when an id is not registered in the Context
     * @example
     * const thread = await threads.getThread(threadId);
     * await threads.updateThread(
     *     threadId,
     *     await connection.resolveUsers(contextId, thread.users),
     *     await connection.resolveUsers(contextId, thread.managers),
     *     thread.publicMeta, thread.privateMeta, thread.version, false, false,
     * );
     */
    async resolveUsers(contextId: string, userIds?: string[]): Promise<UserWithPubKey[]> {
        const found = new Map<string, UserWithPubKey>();
        for (let skip = 0; ; skip += 100) {
            const page = await this.listContextUsers(contextId, {
                skip,
                limit: 100,
                sortOrder: "asc",
            });
            for (const info of page.readItems) found.set(info.user.userId, info.user);
            if (found.size >= page.totalAvailable || page.readItems.length === 0) break;
        }
        if (!userIds) return [...found.values()];

        return userIds.map((id) => {
            const user = found.get(id);
            if (!user) throw new Error(`user "${id}" is not registered in context ${contextId}`);
            return user;
        });
    }

    /**
     * Returns the Thread API (encrypted messaging) for this connection.
     *
     * Convenience for `EndpointFactory.createThreadApi(connection)` - both
     * resolve the same cached per-connection instance; no server round-trip
     * happens here.
     *
     * @returns {Promise<ThreadApi>} the per-connection ThreadApi instance
     */
    getThreadApi(): Promise<ThreadApi> {
        return this.services.createThreadApi(this);
    }

    /**
     * Returns the Store API (encrypted file storage) for this connection.
     *
     * Convenience for `EndpointFactory.createStoreApi(connection)`; resolves the
     * same cached per-connection instance.
     *
     * @returns {Promise<StoreApi>} the per-connection StoreApi instance
     */
    getStoreApi(): Promise<StoreApi> {
        return this.services.createStoreApi(this);
    }

    /**
     * Returns the Inbox API (one-way encrypted submissions) for this connection.
     *
     * Convenience for `EndpointFactory.createInboxApi(connection)`; resolves the
     * same cached per-connection instance. Works on a guest connection from
     * {@link EndpointFactory.connectPublic}.
     *
     * @returns {Promise<InboxApi>} the per-connection InboxApi instance
     */
    getInboxApi(): Promise<InboxApi> {
        return this.services.createInboxApi(this);
    }

    /**
     * Returns the KVDB API (encrypted key-value storage) for this connection.
     *
     * Convenience for `EndpointFactory.createKvdbApi(connection)`; resolves the
     * same cached per-connection instance.
     *
     * @returns {Promise<KvdbApi>} the per-connection KvdbApi instance
     */
    getKvdbApi(): Promise<KvdbApi> {
        return this.services.createKvdbApi(this);
    }

    /**
     * Returns the Search API (full-text search indexes) for this connection.
     *
     * Convenience for `EndpointFactory.createSearchApi(connection)`; resolves
     * the same cached per-connection instance and builds the StoreApi, KvdbApi
     * and locking it depends on on first use.
     *
     * @returns {Promise<SearchApi>} the per-connection SearchApi instance
     */
    getSearchApi(): Promise<SearchApi> {
        return this.services.createSearchApi(this);
    }

    /**
     * Returns the Event API (custom encrypted Context events) for this connection.
     *
     * Convenience for `EndpointFactory.createEventApi(connection)`; resolves the
     * same cached per-connection instance.
     *
     * @returns {Promise<EventApi>} the per-connection EventApi instance
     */
    getEventApi(): Promise<EventApi> {
        return this.services.createEventApi(this);
    }

    /**
     * Returns the Stream API (E2EE WebRTC audio/video) for this connection.
     *
     * Convenience for `EndpointFactory.createStreamApi(connection)`; resolves the
     * same cached per-connection instance and wires up the WebRTC client stack on
     * first use.
     *
     * @returns {Promise<StreamApi>} the per-connection StreamApi instance
     */
    getStreamApi(): Promise<StreamApi> {
        return this.services.createStreamApi(this);
    }

    /**
     * Returns the Group API (Groups granted access to containers as a unit) for
     * this connection.
     *
     * Convenience for `EndpointFactory.createGroupApi(connection)`; resolves the
     * same cached per-connection instance that every container API of this
     * connection is built on.
     *
     * @returns {Promise<GroupApi>} the per-connection GroupApi instance
     */
    getGroupApi(): Promise<GroupApi> {
        return this.services.createGroupApi(this);
    }

    /**
     * The Groups and Spaces of one Context, addressed by the entity of your app
     * they serve instead of by an ID read from a server. Built on
     * {@link getGroupApi}; see {@link GroupClient}.
     *
     * Each call makes a new client object for the Context; it sends nothing to
     * PrivMX Bridge and creates no Group. Keep one per Context and reuse it.
     *
     * @param {string} contextId the Context the Groups live in
     * @returns {Promise<GroupClient>} a client for that Context
     */
    async createGroupClient(contextId: string): Promise<GroupClient> {
        return new GroupClient(await this.getGroupApi(), contextId, () => this.getEventManager());
    }

    /**
     * Returns the single {@link EventManager} for this connection. Subscribe to
     * events of any module (Threads, Stores, Inboxes, KVDBs, Streams, Groups, custom events, user
     * and connection-state) through it - build entries with the typed
     * `create*Subscription` helpers and mix modules freely in one `subscribe()`.
     *
     * It is attached to the shared application-wide event loop (started on first
     * use) and cached per connection, so repeated calls return the same manager
     * (one dispatcher registration on the loop).
     *
     * @returns {Promise<EventManager>} the per-connection event manager
     */
    getEventManager(): Promise<EventManager> {
        if (!this.eventManager) {
            this.eventManager = (async () => {
                const loop = await this.services.getEventLoop();
                const connectionId = `${await this.getConnectionId()}`;
                const manager = new EventManager((module) => {
                    switch (module) {
                        case "thread":
                            return this.getThreadApi();
                        case "store":
                            return this.getStoreApi();
                        case "inbox":
                            return this.getInboxApi();
                        case "kvdb":
                            return this.getKvdbApi();
                        case "group":
                            return this.getGroupApi();
                        case "stream":
                            return this.getStreamApi();
                        case "groupCustom":
                            // Same GroupApi, but the query is built from a channel name
                            // instead of a GroupEventType - hence its own module.
                            return this.getGroupApi().then((api) => ({
                                subscribeFor: (queries: string[]) => api.subscribeFor(queries),
                                unsubscribeFrom: (ids: string[]) => api.unsubscribeFrom(ids),
                                buildSubscriptionQuery: (
                                    channelName: string,
                                    selectorType: GroupEventSelectorType,
                                    selectorId: string,
                                ) =>
                                    api.buildCustomEventSubscriptionQuery(
                                        channelName,
                                        selectorType,
                                        selectorId,
                                    ),
                            }));
                        case "event":
                            return this.getEventApi();
                        case "user":
                            return this;
                        case "connection":
                            return connectionStatusSubscriber(connectionId);
                        default:
                            throw new Error(`Unknown event module: ${module}`);
                    }
                });
                loop.register(manager);
                return manager;
            })();
        }
        return this.eventManager;
    }

    /**
     * Closes the session with the Bridge and releases all native resources of
     * this connection.
     *
     * Closes the server session, then invalidates and deletes every API
     * instance created from this connection (ThreadApi, StoreApi, …, including
     * WebRTC stream sessions and the E2EE worker of StreamApi) inside the WASM
     * module - equivalent C++ objects are freed, so no manual per-API cleanup
     * is needed.
     *
     * Call once when the user logs out or the application shuts down. This is
     * the last step of the connection workflow; afterwards any method on this
     * connection or its APIs throws an `Error`, and a fresh
     * {@link EndpointFactory.connect} is required to continue.
     */
    async disconnect(): Promise<void> {
        await this.detachEventManager();
        await this.native.disconnect(this.servicePtr, []);
        await this.freeApis();
        await this.native.deleteConnection(this.servicePtr);
    }

    /**
     * Removes this connection's event manager from the shared event loop so it
     * stops receiving events and is no longer retained by the loop. No-op if no
     * event manager was created. Runs before native teardown so a getConnectionId()
     * still in flight (during manager construction) can complete.
     * @internal
     */
    private async detachEventManager(): Promise<void> {
        if (!this.eventManager) {
            return;
        }
        const manager = await this.eventManager;
        const loop = await this.services.getEventLoop();
        loop.unregister(manager);
        this.eventManager = undefined;
    }

    /**
     * Installs an application-defined callback used to verify the authors of
     * received data against an external source of truth.
     *
     * Whenever the WASM core decrypts container data (messages, files,
     * entries…), it batches the senders' `userId`/`pubKey` pairs and invokes
     * your {@link UserVerifierInterface.verify} implementation; entries voted
     * `false` are reported as unverified to the caller.
     *
     * Use it to defend against a malicious or compromised Bridge server
     * substituting public keys - verify the key↔user binding in your
     * application server or a PKI. Set it right after
     * {@link EndpointFactory.connect}, before reading any container data.
     *
     * @param {UserVerifierInterface} verifier object whose `verify(request)`
     *   resolves to one boolean per request item (`true` = sender authentic)
     * @returns {Promise<void>} resolves when the verifier has been registered with the WASM core
     */
    setUserVerifier(verifier: UserVerifierInterface): Promise<void> {
        return this.native.setUserVerifier(this.servicePtr, [this.servicePtr, verifier]);
    }

    /**
     * Gives the connection a place to keep, between sessions, what this device
     * has already verified about Groups and Spaces, and the keys key continuity
     * accepted - see {@link PinStore}. Without it a reload forgets, and a Bridge
     * may serve an older history or swap a key. With a `deviceStore` in
     * {@link EndpointFactory.setup} every connection gets one without this call.
     *
     * Call it right after connecting, before `getGroupApi()`, `createGroupClient()` or any
     * other API of this connection: each reads the store when it is created.
     *
     * @param {PinStore} store e.g. `new IndexedDbPinStore()`
     * @returns {Promise<void>} resolves when the store is registered with the WASM core
     * @throws {Error} when this connection already has a GroupApi, which would not see the store
     * @throws {NativeError} `LOCAL_STATE_INTEGRITY` when key continuity is on and the store's key pins
     *   fail their integrity check; the store is not taken
     */
    async setPinStore(store: PinStore): Promise<void> {
        if (this.hasApi("groups")) {
            throw new Error(
                "setPinStore after the GroupApi was made: call it right after connecting",
            );
        }
        return this.native.setPinStore(this.servicePtr, store);
    }

    /**
     * After the user's identity key changed and the previous one is still at
     * hand: from then on every GroupApi of this connection re-wraps the
     * caller's own leaf to the current key by itself, the first time it reads a
     * Group the current key does not open; a GroupApi made earlier picks it up
     * too. Call it right after connecting and after {@link setPinStore}, on
     * every start for as long as some Group may still be waiting.
     *
     * Without the previous key there is nothing to renew with: another member
     * lets the user back in with {@link GroupApi.replaceGroupMemberKeys}.
     *
     * @param {string} previousUserPrivKey the previous identity private key in WIF
     * @returns {Promise<void>} resolves once the previous key is adopted
     */
    renewIdentity(previousUserPrivKey: string): Promise<void> {
        return this.native.renewIdentity(this.servicePtr, [previousUserPrivKey]);
    }

    /**
     * Sets the built-in key-continuity verifier as this connection's
     * UserVerifier: the first key a user of a Context is seen with is taken as
     * theirs (trust on first use), and any other key for that user is refused
     * until {@link acceptKeyChange}. For an application with no server of its
     * own to ask; one that has such a service should implement
     * {@link UserVerifierInterface} instead, which also covers the first key.
     *
     * Not the default, and not free of consequences. What it knows lives in
     * this connection's memory, and in its {@link PinStore} when it has one:
     * without a store every new connection trusts first use again and has to
     * be told again of every change it must accept. And a user whose
     * key changed is refused wherever both keys appear: in a Group's history
     * after a leaf renewal, or on an item one user wrote and another edited.
     * Call it right after connecting, before creating any module API.
     *
     * @throws {NativeError} `LOCAL_STATE_INTEGRITY` when the pin store's key pins fail their integrity
     *   check; the connection is left as it was
     */
    useKeyContinuity(): Promise<void> {
        return this.native.useKeyContinuity(this.servicePtr, []);
    }

    /**
     * Tells this connection that a user's identity key changed, and that the
     * application has checked the change. For a connection that keeps to key
     * continuity ({@link useKeyContinuity}).
     *
     * After this call `newPubKey` is the user's key; `previousPubKey` stays
     * good for what is dated before this call, and for nothing dated later.
     * The knowledge lives in this connection's memory, and in its
     * {@link PinStore} when it has one.
     *
     * The change is checked, not taken on the application's word: `newPubKey`
     * must be the key the Bridge lists for `userId` in that Context now (the
     * call asks the Bridge), `previousPubKey` the key this connection knows the
     * user by, and neither key may be pinned to another user of that Context.
     * Pass a pair the application checked itself: the pair a failed decryption
     * reports names the author the envelope claims, which is the writer's word.
     *
     * A GroupApi envelope is checked as of now, not as of the date it claims
     * (that date is the signer's word, and a stolen retired key could backdate
     * it): an envelope signed with `previousPubKey` is refused once this call
     * retired it, as it is after {@link renewIdentity}. Re-encrypt what must
     * stay readable before the change.
     *
     * Rejects with `InvalidParams` when `newPubKey` is not the key the Bridge
     * lists for `userId` there, when `previousPubKey` is not the key this
     * connection knows the user by, when either key is pinned to another user
     * of that Context, or when key continuity is not on: the application's own
     * verifier decides then, and is the thing to update.
     *
     * @param {string} contextId ID of the Context the user belongs to
     * @param {string} userId ID of the user
     * @param {string} previousPubKey the key the user had, in Base58DER
     * @param {string} newPubKey the key the user has now, in Base58DER
     */
    acceptKeyChange(
        contextId: string,
        userId: string,
        previousPubKey: string,
        newPubKey: string,
    ): Promise<void> {
        return this.native.acceptKeyChange(this.servicePtr, [
            contextId,
            userId,
            previousPubKey,
            newPubKey,
        ]);
    }

    private async freeApis() {
        for (const apiId in this.apisRefs) {
            this.jsApiInstances[apiId]?.destroyRefs();
            if (this.nativeApisDeps[apiId]) {
                await this.nativeApisDeps[apiId].deleteApi(this.apisRefs[apiId]._apiServicePtr);
            }
        }
    }
}
