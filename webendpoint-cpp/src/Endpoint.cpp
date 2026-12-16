/*
PrivMX Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

#include "Endpoint.hpp"

#include <emscripten/proxying.h>
#include <emscripten/threading.h>

#include <optional>
#include <privmx/endpoint/core/UserVerifierInterface.hpp>
#include <privmx/endpoint/core/varinterface/ConnectionVarInterface.hpp>
#include <privmx/endpoint/core/varinterface/EventQueueVarInterface.hpp>
#include <privmx/endpoint/crypto/varinterface/CryptoApiVarInterface.hpp>
#include <privmx/endpoint/crypto/varinterface/ExtKeyVarInterface.hpp>
#include <privmx/endpoint/event/varinterface/EventApiVarInterface.hpp>
#include <privmx/endpoint/group/varinterface/GroupApiVarInterface.hpp>
#include <privmx/endpoint/inbox/varinterface/InboxApiVarInterface.hpp>
#include <privmx/endpoint/kvdb/varinterface/KvdbApiVarInterface.hpp>
#include <privmx/endpoint/lock/varinterface/LockApiVarInterface.hpp>
#include <privmx/endpoint/search/varinterface/SearchApiVarInterface.hpp>
#include <privmx/endpoint/store/cache/GlobalCache.hpp>
#include <privmx/endpoint/store/varinterface/StoreApiVarInterface.hpp>
#include <privmx/endpoint/thread/varinterface/ThreadApiVarInterface.hpp>

#include "AsyncEngine.hpp"
#include "CustomPinStoreInterface.hpp"
#include "CustomUserVerifierInterface.hpp"
#include "JsChunkCache.hpp"
#include "Macros.hpp"
#include "Mapper.hpp"
#include "WebRtcInterfaceImpl.hpp"
#include "privmx/endpoint/core/VarDeserializer.hpp"
#include "privmx/endpoint/core/VarSerializer.hpp"
#include "privmx/endpoint/stream/varinterface/StreamApiLowVarInterface.hpp"

using namespace privmx::endpoint;
using namespace privmx::webendpoint;
using namespace privmx::webendpoint::api;

namespace {
// The WASM heap is fixed (-sINITIAL_MEMORY 248 MiB, no growth), and the core's default chunk cache
// limit (512 MiB) is larger than all of it: reading enough Store or Search Index data ran the module
// out of memory before the cache evicted anything. Runs at module load, before any connect().
// The default; EndpointFactory.setup({ memoryCacheBytes, chunkCache }) overrides it (Endpoint_setChunkCache).
const bool chunkCacheLimited = (store::GlobalCache::setChunksCacheMaxBytes(32 * 1024 * 1024), true);
}  // namespace

using EventQueueVar = privmx::endpoint::core::EventQueueVarInterface;
using ConnectionVar = privmx::endpoint::core::ConnectionVarInterface;
using ThreadApiVar = privmx::endpoint::thread::ThreadApiVarInterface;
using StoreApiVar = privmx::endpoint::store::StoreApiVarInterface;
using InboxApiVar = privmx::endpoint::inbox::InboxApiVarInterface;
using KvdbApiVar = privmx::endpoint::kvdb::KvdbApiVarInterface;
using GroupApiVar = privmx::endpoint::group::GroupApiVarInterface;
using CryptoApiVar = privmx::endpoint::crypto::CryptoApiVarInterface;
using EventApiVar = privmx::endpoint::event::EventApiVarInterface;
using ExtKeyVar = privmx::endpoint::crypto::ExtKeyVarInterface;
using StreamApiVar = privmx::endpoint::stream::StreamApiLowVarInterface;
using SearchApiVar = privmx::endpoint::search::SearchApiVarInterface;
using LockApiVar = privmx::endpoint::lock::LockApiVarInterface;

using UserVerifierInterface = privmx::endpoint::core::UserVerifierInterface;
using VerificationRequest = privmx::endpoint::core::VerificationRequest;

namespace privmx {
namespace webendpoint {
namespace api {

void setResultsCallback(emscripten::val callback) {
    AsyncEngine::getInstance()->setResultsCallback(callback);
}

// A container module is group-aware only when handed a GroupApi that has already been
// created; ptr 0 keeps it group-unaware (as when the C++ API is built without one).
static std::optional<group::GroupApi> groupApiOf(int groupApiPtr) {
    if (groupApiPtr == 0) {
        return std::nullopt;
    }
    return ((GroupApiVar*)groupApiPtr)->getApi();
}

void EventQueue_newEventQueue(int taskId) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&] {
        auto service =
            new EventQueueVar(core::EventQueue::getInstance(),
                              core::VarSerializer::Options{
                                  .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)service;
    });
}
void EventQueue_deleteEventQueue(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (EventQueueVar*)ptr; });
}
API_FUNCTION(EventQueue, emitBreakEvent)
API_FUNCTION(EventQueue, waitEvent)
API_FUNCTION(EventQueue, getEvent)

void Connection_newConnection(int taskId) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&] {
        auto service = new ConnectionVar(core::VarSerializer::Options{
            .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)service;
    });
}
void Connection_deleteConnection(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (ConnectionVar*)ptr; });
}
API_FUNCTION(Connection, connect)
API_FUNCTION(Connection, connectPublic)
API_FUNCTION(Connection, getConnectionId)
API_FUNCTION(Connection, listContexts)
API_FUNCTION(Connection, listContextUsers)
API_FUNCTION(Connection, subscribeFor)
API_FUNCTION(Connection, unsubscribeFrom)
API_FUNCTION(Connection, buildSubscriptionQuery)
API_FUNCTION(Connection, disconnect)
API_FUNCTION(Connection, renewIdentity)
API_FUNCTION(Connection, acceptKeyChange)
API_FUNCTION(Connection, useKeyContinuity)

void Connection_newUserVerifierInterface(int taskId, int connectionPtr, int interfaceBindId) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, interfaceBindId] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto customInterfaceRawPtr = new UserVerifierHolder(interfaceBindId);
        connection->getApi().setUserVerifier(customInterfaceRawPtr->getInstance());
        return (int)customInterfaceRawPtr;
    });
}

void Connection_deleteUserVerifierInterface(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (UserVerifierHolder*)ptr; });
}

// The connection owns the store. Set it before any module API is made: each reads it when created.
void Connection_setPinStore(int taskId, int connectionPtr, int interfaceBindId) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, interfaceBindId] {
        ((ConnectionVar*)connectionPtr)
            ->getApi()
            .setPinStore(std::make_shared<CustomPinStoreInterface>(interfaceBindId));
    });
}

// The runtime-wide chunk cache. Takes effect only before the first connection (the core freezes it on
// first use). interfaceBindId < 0: memory only; memoryBytes 0 turns the cache off.
void Endpoint_setChunkCache(int taskId, int interfaceBindId, int memoryBytes) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [interfaceBindId, memoryBytes] {
        const auto bytes = static_cast<size_t>(memoryBytes);
        if (interfaceBindId >= 0) {
            store::GlobalCache::setChunksCache(std::make_shared<TieredChunkCache>(
                store::GlobalCache::createMemoryCache(bytes), std::make_shared<JsChunkCache>(interfaceBindId)));
        } else if (bytes == 0) {
            store::GlobalCache::setChunksCacheEnabled(false);
        } else {
            store::GlobalCache::setChunksCacheMaxBytes(bytes);
        }
    });
}

void GroupApi_newGroupApi(int taskId, int connectionPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto groupApi =
            new GroupApiVar(connection->getApi(),
                            core::VarSerializer::Options{
                                .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)groupApi;
    });
}
void GroupApi_deleteGroupApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (GroupApiVar*)ptr; });
}
API_FUNCTION(GroupApi, create)
API_FUNCTION(GroupApi, createGroup)
API_FUNCTION(GroupApi, addGroupMembers)
API_FUNCTION(GroupApi, removeGroupMembers)
API_FUNCTION(GroupApi, updateGroupPublicMeta)
API_FUNCTION(GroupApi, updateGroupPrivateMeta)
API_FUNCTION(GroupApi, deleteGroup)
API_FUNCTION(GroupApi, getGroup)
API_FUNCTION(GroupApi, listGroups)
API_FUNCTION(GroupApi, encrypt)
API_FUNCTION(GroupApi, encryptAnonymously)
API_FUNCTION(GroupApi, decrypt)
API_FUNCTION(GroupApi, beginFileEncryption)
API_FUNCTION(GroupApi, beginFileEncryptionAnonymously)
API_FUNCTION(GroupApi, encryptFileChunk)
API_FUNCTION(GroupApi, finishFileEncryption)
API_FUNCTION(GroupApi, beginFileDecryption)
API_FUNCTION(GroupApi, decryptFileChunk)
API_FUNCTION(GroupApi, seekInEncryptedFile)
API_FUNCTION(GroupApi, finishFileDecryption)
API_FUNCTION(GroupApi, sendCustomEvent)
API_FUNCTION(GroupApi, subscribeFor)
API_FUNCTION(GroupApi, unsubscribeFrom)
API_FUNCTION(GroupApi, buildSubscriptionQuery)
API_FUNCTION(GroupApi, buildCustomEventSubscriptionQuery)
API_FUNCTION(GroupApi, rotateGroupKey)
API_FUNCTION(GroupApi, decryptMany)
API_FUNCTION(GroupApi, encryptAsOutsider)
API_FUNCTION(GroupApi, decryptFromOutsider)
API_FUNCTION(GroupApi, decryptAnonymous)
API_FUNCTION(GroupApi, decryptShared)
API_FUNCTION(GroupApi, peekEnvelope)
API_FUNCTION(GroupApi, deriveGroupId)
API_FUNCTION(GroupApi, getGroups)
API_FUNCTION(GroupApi, getGroupPublicKey)
API_FUNCTION(GroupApi, setGroupVisibility)
API_FUNCTION(GroupApi, replaceGroupMemberKeys)
API_FUNCTION(GroupApi, setGroupRoles)
API_FUNCTION(GroupApi, updateGroupRules)
API_FUNCTION(GroupApi, getGroupLog)
API_FUNCTION(GroupApi, createSpace)
API_FUNCTION(GroupApi, deriveSpaceId)
API_FUNCTION(GroupApi, getSpace)
API_FUNCTION(GroupApi, listSpaces)
API_FUNCTION(GroupApi, deleteSpace)
API_FUNCTION(GroupApi, addSpaceRecipients)
API_FUNCTION(GroupApi, removeSpaceRecipients)
API_FUNCTION(GroupApi, rotateSpaceKey)
API_FUNCTION(GroupApi, setSpaceRoles)
API_FUNCTION(GroupApi, updateSpaceRules)
API_FUNCTION(GroupApi, updateSpacePublicMeta)
API_FUNCTION(GroupApi, updateSpacePrivateMeta)
API_FUNCTION(GroupApi, encryptInSpace)
API_FUNCTION(GroupApi, decryptInSpace)
API_FUNCTION(GroupApi, decryptManyInSpace)
API_FUNCTION(GroupApi, beginFileEncryptionInSpace)
API_FUNCTION(GroupApi, beginFileDecryptionInSpace)
API_FUNCTION(GroupApi, beginSequenceInSpace)
API_FUNCTION(GroupApi, openSequenceInSpace)
API_FUNCTION(GroupApi, getSpaceSequenceOrigin)
API_FUNCTION(GroupApi, getSequenceAuthor)
API_FUNCTION(GroupApi, encodePath)
API_FUNCTION(GroupApi, getSpaceLog)
API_FUNCTION(GroupApi, abortFile)
API_FUNCTION(GroupApi, beginFileEncryptionAsOutsider)
API_FUNCTION(GroupApi, beginFileDecryptionFromOutsider)
API_FUNCTION(GroupApi, beginAnonymousFileDecryption)
API_FUNCTION(GroupApi, beginSharedFileDecryption)
API_FUNCTION(GroupApi, getFileCipherRange)
API_FUNCTION(GroupApi, beginSequence)
API_FUNCTION(GroupApi, getSequenceHeader)
API_FUNCTION(GroupApi, appendToSequence)
API_FUNCTION(GroupApi, checkpointSequence)
API_FUNCTION(GroupApi, finishSequence)
API_FUNCTION(GroupApi, openSequence)
API_FUNCTION(GroupApi, readSequenceItem)
API_FUNCTION(GroupApi, verifySequenceMark)
API_FUNCTION(GroupApi, closeSequence)
API_FUNCTION(GroupApi, peekSequenceItem)

void ThreadApi_newThreadApi(int taskId, int connectionPtr, int groupApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, groupApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto threadApi =
            new ThreadApiVar(connection->getApi(),
                             core::VarSerializer::Options{
                                 .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING},
                             groupApiOf(groupApiPtr));
        return (int)threadApi;
    });
}
void ThreadApi_deleteThreadApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (ThreadApiVar*)ptr; });
}
API_FUNCTION(ThreadApi, create)
API_FUNCTION(ThreadApi, createThread)
API_FUNCTION(ThreadApi, updateThread)
API_FUNCTION(ThreadApi, deleteThread)
API_FUNCTION(ThreadApi, getThread)
API_FUNCTION(ThreadApi, listThreads)
API_FUNCTION(ThreadApi, getMessage)
API_FUNCTION(ThreadApi, listMessages)
API_FUNCTION(ThreadApi, sendMessage)
API_FUNCTION(ThreadApi, deleteMessage)
API_FUNCTION(ThreadApi, updateMessage)
API_FUNCTION(ThreadApi, rotateThreadKeys)
API_FUNCTION(ThreadApi, subscribeFor)
API_FUNCTION(ThreadApi, unsubscribeFrom)
API_FUNCTION(ThreadApi, buildSubscriptionQuery)

void StoreApi_newStoreApi(int taskId, int connectionPtr, int groupApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, groupApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto threadApi =
            new StoreApiVar(connection->getApi(),
                            core::VarSerializer::Options{
                                .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING},
                            groupApiOf(groupApiPtr));
        return (int)threadApi;
    });
}
void StoreApi_deleteStoreApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (StoreApiVar*)ptr; });
}
API_FUNCTION(StoreApi, create)
API_FUNCTION(StoreApi, createStore)
API_FUNCTION(StoreApi, updateStore)
API_FUNCTION(StoreApi, deleteStore)
API_FUNCTION(StoreApi, getStore)
API_FUNCTION(StoreApi, listStores)
API_FUNCTION(StoreApi, createFile)
API_FUNCTION(StoreApi, updateFile)
API_FUNCTION(StoreApi, updateFileMeta)
API_FUNCTION(StoreApi, writeToFile)
API_FUNCTION(StoreApi, deleteFile)
API_FUNCTION(StoreApi, getFile)
API_FUNCTION(StoreApi, listFiles)
API_FUNCTION(StoreApi, openFile)
API_FUNCTION(StoreApi, readFromFile)
API_FUNCTION(StoreApi, seekInFile)
API_FUNCTION(StoreApi, closeFile)
API_FUNCTION(StoreApi, syncFile)
API_FUNCTION(StoreApi, rotateStoreKeys)
API_FUNCTION(StoreApi, subscribeFor)
API_FUNCTION(StoreApi, unsubscribeFrom)
API_FUNCTION(StoreApi, buildSubscriptionQuery)

void InboxApi_newInboxApi(int taskId, int connectionPtr, int threadApiPtr, int storeApiPtr, int groupApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, threadApiPtr, storeApiPtr, groupApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto threadApi = (ThreadApiVar*)threadApiPtr;
        auto storeApi = (StoreApiVar*)storeApiPtr;
        auto inboxApi =
            new InboxApiVar(connection->getApi(), threadApi->getApi(), storeApi->getApi(),
                            core::VarSerializer::Options{
                                .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING},
                            groupApiOf(groupApiPtr));
        return (int)inboxApi;
    });
}
void InboxApi_deleteInboxApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (InboxApiVar*)ptr; });
}
API_FUNCTION(InboxApi, create)
API_FUNCTION(InboxApi, createInbox)
API_FUNCTION(InboxApi, updateInbox)
API_FUNCTION(InboxApi, getInbox)
API_FUNCTION(InboxApi, listInboxes)
API_FUNCTION(InboxApi, getInboxPublicView)
API_FUNCTION(InboxApi, deleteInbox)
API_FUNCTION(InboxApi, prepareEntry)
API_FUNCTION(InboxApi, sendEntry)
API_FUNCTION(InboxApi, readEntry)
API_FUNCTION(InboxApi, listEntries)
API_FUNCTION(InboxApi, deleteEntry)
API_FUNCTION(InboxApi, createFileHandle)
API_FUNCTION(InboxApi, writeToFile)
API_FUNCTION(InboxApi, openFile)
API_FUNCTION(InboxApi, readFromFile)
API_FUNCTION(InboxApi, seekInFile)
API_FUNCTION(InboxApi, closeFile)
API_FUNCTION(InboxApi, rotateInboxKeys)
API_FUNCTION(InboxApi, subscribeFor)
API_FUNCTION(InboxApi, unsubscribeFrom)
API_FUNCTION(InboxApi, buildSubscriptionQuery)

void KvdbApi_newKvdbApi(int taskId, int connectionPtr, int groupApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, groupApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto kvdbApi =
            new KvdbApiVar(connection->getApi(),
                           core::VarSerializer::Options{
                               .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING},
                           groupApiOf(groupApiPtr));
        return (int)kvdbApi;
    });
}
void KvdbApi_deleteKvdbApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (KvdbApiVar*)ptr; });
}
API_FUNCTION(KvdbApi, create)
API_FUNCTION(KvdbApi, createKvdb)
API_FUNCTION(KvdbApi, updateKvdb)
API_FUNCTION(KvdbApi, deleteKvdb)
API_FUNCTION(KvdbApi, getKvdb)
API_FUNCTION(KvdbApi, listKvdbs)
API_FUNCTION(KvdbApi, getEntry)
API_FUNCTION(KvdbApi, hasEntry)
API_FUNCTION(KvdbApi, listEntriesKeys)
API_FUNCTION(KvdbApi, listEntries)
API_FUNCTION(KvdbApi, setEntry)
API_FUNCTION(KvdbApi, deleteEntry)
API_FUNCTION(KvdbApi, deleteEntries)
API_FUNCTION(KvdbApi, rotateKvdbKeys)
API_FUNCTION(KvdbApi, subscribeFor)
API_FUNCTION(KvdbApi, unsubscribeFrom)
API_FUNCTION(KvdbApi, buildSubscriptionQuery)
API_FUNCTION(KvdbApi, buildSubscriptionQueryForSelectedEntry)

void CryptoApi_newCryptoApi(int taskId) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&] {
        auto service = new CryptoApiVar(core::VarSerializer::Options{
            .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)service;
    });
}
void CryptoApi_deleteCryptoApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (CryptoApiVar*)ptr; });
}
API_FUNCTION(CryptoApi, create)
API_FUNCTION(CryptoApi, signData)
API_FUNCTION(CryptoApi, verifySignature)
API_FUNCTION(CryptoApi, generatePrivateKey)
API_FUNCTION(CryptoApi, derivePrivateKey)
API_FUNCTION(CryptoApi, derivePrivateKey2)
API_FUNCTION(CryptoApi, derivePublicKey)
API_FUNCTION(CryptoApi, generateKeySymmetric)
API_FUNCTION(CryptoApi, encryptDataSymmetric)
API_FUNCTION(CryptoApi, decryptDataSymmetric)
API_FUNCTION(CryptoApi, convertPEMKeytoWIFKey)
API_FUNCTION(CryptoApi, generateBip39)
API_FUNCTION(CryptoApi, fromMnemonic)
API_FUNCTION(CryptoApi, fromEntropy)
API_FUNCTION(CryptoApi, entropyToMnemonic)
API_FUNCTION(CryptoApi, mnemonicToEntropy)
API_FUNCTION(CryptoApi, mnemonicToSeed)

void ExtKey_deleteExtKey(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (ExtKeyVar*)ptr; });
}

void ExtKey_fromSeed(int taskId, emscripten::val args) {
    Poco::Dynamic::Var argsVar = Mapper::map(args);
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, argsVar] {
        auto service = new ExtKeyVar(core::VarSerializer::Options{
            .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return service->fromSeed(argsVar);
    });
}

void ExtKey_fromBase58(int taskId, emscripten::val args) {
    Poco::Dynamic::Var argsVar = Mapper::map(args);
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, argsVar] {
        auto service = new ExtKeyVar(core::VarSerializer::Options{
            .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return service->fromBase58(argsVar);
    });
}

void ExtKey_generateRandom(int taskId, emscripten::val args) {
    Poco::Dynamic::Var argsVar = Mapper::map(args);
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, argsVar] {
        auto service = new ExtKeyVar(core::VarSerializer::Options{
            .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return service->generateRandom(argsVar);
    });
}

API_FUNCTION(ExtKey, derive)
API_FUNCTION(ExtKey, deriveHardened)
API_FUNCTION(ExtKey, getPrivatePartAsBase58)
API_FUNCTION(ExtKey, getPublicPartAsBase58)
API_FUNCTION(ExtKey, getPrivateKey)
API_FUNCTION(ExtKey, getPublicKey)
API_FUNCTION(ExtKey, getPrivateEncKey)
API_FUNCTION(ExtKey, getPublicKeyAsBase58Address)
API_FUNCTION(ExtKey, getChainCode)
API_FUNCTION(ExtKey, verifyCompactSignatureWithHash)
API_FUNCTION(ExtKey, isPrivate)

void EventApi_newEventApi(int taskId, int connectionPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto api =
            new EventApiVar(connection->getApi(),
                            core::VarSerializer::Options{
                                .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)api;
    });
}
void EventApi_deleteEventApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (EventApiVar*)ptr; });
}
API_FUNCTION(EventApi, create)
API_FUNCTION(EventApi, emitEvent)
API_FUNCTION(EventApi, subscribeFor)
API_FUNCTION(EventApi, unsubscribeFrom)
API_FUNCTION(EventApi, buildSubscriptionQuery)

void StreamApi_newStreamApi(int taskId, int connectionPtr, int eventsPtr, int webRtcInterfaceBindId, int groupApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, webRtcInterfaceBindId, groupApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;

        // StreamApiLowVarInterface no longer takes an EventApi; it owns its own
        // subscriptions internally. Construct with (connection, serializer, groupApi).
        auto streamsApi =
            new StreamApiVar(connection->getApi(),
                             core::VarSerializer{core::VarSerializer::Options{
                                 .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING}},
                             groupApiOf(groupApiPtr));

        auto webRtcInterface = std::make_shared<stream::WebRtcInterfaceImpl>(webRtcInterfaceBindId);
        streamsApi->setWebRtcInterface(webRtcInterface);

        return (int)streamsApi;
    });
}
void StreamApi_deleteStreamApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (StreamApiVar*)ptr; });
}

API_FUNCTION(StreamApi, create)
API_FUNCTION(StreamApi, createStreamRoom)
API_FUNCTION(StreamApi, updateStreamRoom)
API_FUNCTION(StreamApi, deleteStreamRoom)
API_FUNCTION(StreamApi, getStreamRoom)
API_FUNCTION(StreamApi, listStreamRooms)
API_FUNCTION(StreamApi, createStream)
API_FUNCTION(StreamApi, publishStream)
API_FUNCTION(StreamApi, updateStream)
API_FUNCTION(StreamApi, removeStream)
API_FUNCTION(StreamApi, joinStreamRoom)
API_FUNCTION(StreamApi, listStreams)
API_FUNCTION(StreamApi, listStreamRoomParticipants)
API_FUNCTION(StreamApi, leaveStreamRoom)

API_FUNCTION(StreamApi, createSubscriberStream)
API_FUNCTION(StreamApi, updateSubscriberStream)
API_FUNCTION(StreamApi, removeSubscriberStream)

API_FUNCTION(StreamApi, rotateStreamRoomKeys)

API_FUNCTION(StreamApi, getTurnCredentials)
API_FUNCTION(StreamApi, subscribeFor)
API_FUNCTION(StreamApi, unsubscribeFrom)
API_FUNCTION(StreamApi, buildSubscriptionQuery)
API_FUNCTION(StreamApi, trickle)
API_FUNCTION(StreamApi, setNewOfferOnReconfigure)
API_FUNCTION(StreamApi, encryptDataChannelMessage)
API_FUNCTION(StreamApi, decryptDataChannelMessage)

void SearchApi_newSearchApi(int taskId, int connectionPtr, int storeApiPtr, int kvdbApiPtr, int lockApiPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr, storeApiPtr, kvdbApiPtr, lockApiPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto storeApi = (StoreApiVar*)storeApiPtr;
        auto kvdbApi = (KvdbApiVar*)kvdbApiPtr;
        auto lockApi = (LockApiVar*)lockApiPtr;
        auto searchApi =
            new SearchApiVar(connection->getApi(), storeApi->getApi(), kvdbApi->getApi(), lockApi->getApi(),
                             core::VarSerializer::Options{
                                 .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)searchApi;
    });
}
void SearchApi_deleteSearchApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (SearchApiVar*)ptr; });
}
API_FUNCTION(SearchApi, create)
API_FUNCTION(SearchApi, createSearchIndex)
API_FUNCTION(SearchApi, updateSearchIndex)
API_FUNCTION(SearchApi, rotateSearchIndexKeys)
API_FUNCTION(SearchApi, deleteSearchIndex)
API_FUNCTION(SearchApi, getSearchIndex)
API_FUNCTION(SearchApi, listSearchIndexes)
API_FUNCTION(SearchApi, openSearchIndex)
API_FUNCTION(SearchApi, closeSearchIndex)
API_FUNCTION(SearchApi, addDocument)
API_FUNCTION(SearchApi, updateDocument)
API_FUNCTION(SearchApi, deleteDocument)
API_FUNCTION(SearchApi, getDocument)
API_FUNCTION(SearchApi, listDocuments)
API_FUNCTION(SearchApi, searchDocuments)
API_FUNCTION(SearchApi, beginTransaction)
API_FUNCTION(SearchApi, commit)
API_FUNCTION(SearchApi, rollback)
API_FUNCTION(SearchApi, optimizeSearchIndex)

void LockApi_newLockApi(int taskId, int connectionPtr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, connectionPtr] {
        auto connection = (ConnectionVar*)connectionPtr;
        auto lockApi =
            new LockApiVar(connection->getApi(),
                           core::VarSerializer::Options{
                               .addType = false, .binaryFormat = core::VarSerializer::Options::PSON_BINARYSTRING});
        return (int)lockApi;
    });
}
void LockApi_deleteLockApi(int taskId, int ptr) {
    AsyncEngine::getInstance()->postWorkerTask(taskId, [&, ptr] { delete (LockApiVar*)ptr; });
}
API_FUNCTION(LockApi, create)
API_FUNCTION(LockApi, lock)
API_FUNCTION(LockApi, unlock)
API_FUNCTION(LockApi, checkReservedLock)

}  // namespace api
}  // namespace webendpoint
}  // namespace privmx
