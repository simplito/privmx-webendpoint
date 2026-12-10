/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { EndpointFactory } from "./service/EndpointFactory.js";
import { NativeError } from "./native/NativeError.js";
export {
    CoreErrorCode,
    ConnectionErrorCode,
    ThreadErrorCode,
    StoreErrorCode,
    InboxErrorCode,
    KvdbErrorCode,
    GroupErrorCode,
    SearchErrorCode,
    LockErrorCode,
    EventErrorCode,
    StreamRoomErrorCode,
} from "./native/NativeErrorCodes.js";
import {
    EventQueue,
    StoreApi,
    ThreadApi,
    InboxApi,
    KvdbApi,
    GroupApi,
    Connection,
    CryptoApi,
    BaseApi,
    StreamApi,
    SearchApi,
    ExtKey,
    EventApi,
    setupAuto,
} from "./service/index.js";
import * as Types from "./Types.js";
import { setEndpointLogger } from "./webStreams/Logger.js";
export type { LogLevelName, LogSink } from "./webStreams/Logger.js";
export type { SetupAutoOptions } from "./service/index.js";

// The single event manager + typed subscription helpers (core `./events` module).
export {
    EventManager,
    createThreadSubscription,
    createStoreSubscription,
    createKvdbSubscription,
    createStreamSubscription,
    createInboxSubscription,
    createGroupSubscription,
    createGroupCustomEventSubscription,
    createEventSubscription,
    createConnectionSubscription,
    createUserEventSubscription,
    ConnectionStatusEventType,
} from "./events/index.js";
export type {
    Channel,
    GenericEvent,
    EventCallback,
    EventModule,
    EventSubscriber,
    EventSubscription,
    ThreadSubscription,
    StoreSubscription,
    InboxSubscription,
    KvdbSubscription,
    StreamSubscription,
    GroupSubscription,
    GroupCustomEventSubscription,
    CustomEventSubscription,
    UserEventSubscription,
    ConnectionStatusSubscription,
    ThreadCallbackPayload,
    StoreCallbackPayload,
    InboxCallbackPayload,
    KvdbCallbackPayload,
    StreamCallbackPayload,
    GroupCallbackPayload,
    GroupCustomCallbackPayload,
    UserEventCallbackPayload,
    EventsCallbackPayload,
} from "./events/index.js";

// Small helpers that need no API instance: data shaping you would otherwise
// write again in every project.
export { groupGrant } from "./service/groupGrant.js";
export { id, NO_LOCATION, ANY_AUTHOR } from "./service/groupPaths.js";
export type { Id, PathSegment, Location, LocationOrNone } from "./service/groupPaths.js";
export type { DecryptOptions, SharedDecryptOptions } from "./service/GroupApi.js";
export { IndexedDbPinStore } from "./service/PinStore.js";
export { IndexedDbChunkCache } from "./service/ChunkCache.js";
export { IndexedDbDeviceStore } from "./service/DeviceStore.js";
export type { DeviceStore, DeviceStoreKind } from "./service/DeviceStore.js";
export type { CacheOptions } from "./service/cacheOptions.js";
export type { ChunkCache, IndexedDbChunkCacheOptions } from "./service/ChunkCache.js";
export type { EndpointSetupOptions } from "./service/EndpointFactory.js";
export type { PinStore } from "./service/PinStore.js";
export { GroupClient } from "./service/groups/GroupClient.js";
export { GroupClientError } from "./service/groups/GroupClientError.js";
export { Group } from "./service/groups/Group.js";
export { GroupOutsider } from "./service/groups/GroupOutsider.js";
export { Space } from "./service/groups/Space.js";
export { SequenceEncryptor } from "./service/groups/SequenceEncryptor.js";
export { SequenceDecryptor } from "./service/groups/SequenceDecryptor.js";
export type { SequenceEvent } from "./service/groups/SequenceDecryptor.js";
export type {
    Subject,
    Place,
    GroupBySubject,
    ClientRecipient,
    ClientSpaceRecipient,
    OpenOptions,
    OpenItem,
    OpenOutcome,
    CreateOptions,
    RulesPreset,
    GroupSignal,
    GroupChange,
    SpaceChange,
} from "./service/groups/types.js";
/** A Group's state, as `group.state()` returns it (the same as `Types.Group`): roster and keys verified, roles and rules the Bridge's. */
export type { Group as GroupState, GroupChangeKind, SpaceChangeKind, SpaceState } from "./Types.js";
export type { UserVerifierInterface } from "./service/UserVerifierInterface.js";
export { serializeObject, deserializeObject, strToUint8, uint8ToStr } from "./extra/utils.js";

// Stream pieces that belong to no single API: drop them into any pipeline.
export { progressStream, takeStream, DEFAULT_CHUNK_SIZE } from "./service/fileStreams.js";
export type {
    FileLike,
    GroupFileReader,
    FileRange,
    GroupFileSealer,
    StoreFileHandle,
    StoreFileWriter,
} from "./service/fileStreams.js";

export {
    EndpointFactory as Endpoint,
    setupAuto,
    NativeError,
    setEndpointLogger,
    Types,
    EventQueue,
    StoreApi,
    ThreadApi,
    InboxApi,
    KvdbApi,
    GroupApi,
    CryptoApi,
    StreamApi,
    SearchApi,
    Connection,
    BaseApi,
    ExtKey,
    EventApi,
};
