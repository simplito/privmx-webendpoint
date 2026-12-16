/*
PrivMX Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

#ifndef _PRIVMXLIB_WEBENDPOINT_ENDPOINT_HPP_
#define _PRIVMXLIB_WEBENDPOINT_ENDPOINT_HPP_

#include <emscripten.h>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include "Macros.hpp"
#include "Mapper.hpp"

namespace privmx {
namespace webendpoint {
namespace api {

void setResultsCallback(emscripten::val callback);

void EventQueue_newEventQueue(int taskId);
void EventQueue_deleteEventQueue(int taskId, int ptr);
API_FUNCTION_HEADER(EventQueue, emitBreakEvent)
API_FUNCTION_HEADER(EventQueue, waitEvent)
API_FUNCTION_HEADER(EventQueue, getEvent)

void Connection_newConnection(int taskId);
void Connection_deleteConnection(int taskId, int ptr);
API_FUNCTION_HEADER(Connection, connect)
API_FUNCTION_HEADER(Connection, connectPublic)
API_FUNCTION_HEADER(Connection, getConnectionId)
API_FUNCTION_HEADER(Connection, listContexts)
API_FUNCTION_HEADER(Connection, listContextUsers)
API_FUNCTION_HEADER(Connection, subscribeFor)
API_FUNCTION_HEADER(Connection, unsubscribeFrom)
API_FUNCTION_HEADER(Connection, buildSubscriptionQuery)
API_FUNCTION_HEADER(Connection, disconnect)
API_FUNCTION_HEADER(Connection, renewIdentity)
API_FUNCTION_HEADER(Connection, acceptKeyChange)
API_FUNCTION_HEADER(Connection, useKeyContinuity)
void Connection_newUserVerifierInterface(int taskId, int connectionPtr, int interfaceBindId);
void Connection_deleteUserVerifierInterface(int taskId, int ptr);
void Connection_setPinStore(int taskId, int connectionPtr, int interfaceBindId);
void Endpoint_setChunkCache(int taskId, int interfaceBindId, int memoryBytes);
emscripten::val callVerifierOnJS(emscripten::val& name, emscripten::val& params);

void GroupApi_newGroupApi(int taskId, int connectionPtr);
void GroupApi_deleteGroupApi(int taskId, int ptr);
API_FUNCTION_HEADER(GroupApi, create)
API_FUNCTION_HEADER(GroupApi, createGroup)
API_FUNCTION_HEADER(GroupApi, addGroupMembers)
API_FUNCTION_HEADER(GroupApi, removeGroupMembers)
API_FUNCTION_HEADER(GroupApi, updateGroupPublicMeta)
API_FUNCTION_HEADER(GroupApi, updateGroupPrivateMeta)
API_FUNCTION_HEADER(GroupApi, deleteGroup)
API_FUNCTION_HEADER(GroupApi, getGroup)
API_FUNCTION_HEADER(GroupApi, listGroups)
API_FUNCTION_HEADER(GroupApi, encrypt)
API_FUNCTION_HEADER(GroupApi, encryptAnonymously)
API_FUNCTION_HEADER(GroupApi, decrypt)
API_FUNCTION_HEADER(GroupApi, beginFileEncryption)
API_FUNCTION_HEADER(GroupApi, beginFileEncryptionAsOutsider)
API_FUNCTION_HEADER(GroupApi, beginFileEncryptionAnonymously)
API_FUNCTION_HEADER(GroupApi, encryptFileChunk)
API_FUNCTION_HEADER(GroupApi, finishFileEncryption)
API_FUNCTION_HEADER(GroupApi, beginFileDecryption)
API_FUNCTION_HEADER(GroupApi, beginFileDecryptionFromOutsider)
API_FUNCTION_HEADER(GroupApi, beginAnonymousFileDecryption)
API_FUNCTION_HEADER(GroupApi, beginSharedFileDecryption)
API_FUNCTION_HEADER(GroupApi, decryptFileChunk)
API_FUNCTION_HEADER(GroupApi, getFileCipherRange)
API_FUNCTION_HEADER(GroupApi, seekInEncryptedFile)
API_FUNCTION_HEADER(GroupApi, finishFileDecryption)
API_FUNCTION_HEADER(GroupApi, beginSequence)
API_FUNCTION_HEADER(GroupApi, getSequenceHeader)
API_FUNCTION_HEADER(GroupApi, appendToSequence)
API_FUNCTION_HEADER(GroupApi, checkpointSequence)
API_FUNCTION_HEADER(GroupApi, finishSequence)
API_FUNCTION_HEADER(GroupApi, openSequence)
API_FUNCTION_HEADER(GroupApi, readSequenceItem)
API_FUNCTION_HEADER(GroupApi, verifySequenceMark)
API_FUNCTION_HEADER(GroupApi, closeSequence)
API_FUNCTION_HEADER(GroupApi, peekSequenceItem)
API_FUNCTION_HEADER(GroupApi, sendCustomEvent)
API_FUNCTION_HEADER(GroupApi, subscribeFor)
API_FUNCTION_HEADER(GroupApi, unsubscribeFrom)
API_FUNCTION_HEADER(GroupApi, buildSubscriptionQuery)
API_FUNCTION_HEADER(GroupApi, buildCustomEventSubscriptionQuery)
API_FUNCTION_HEADER(GroupApi, rotateGroupKey)
API_FUNCTION_HEADER(GroupApi, decryptMany)
API_FUNCTION_HEADER(GroupApi, encryptAsOutsider)
API_FUNCTION_HEADER(GroupApi, decryptFromOutsider)
API_FUNCTION_HEADER(GroupApi, decryptAnonymous)
API_FUNCTION_HEADER(GroupApi, decryptShared)
API_FUNCTION_HEADER(GroupApi, peekEnvelope)
API_FUNCTION_HEADER(GroupApi, deriveGroupId)
API_FUNCTION_HEADER(GroupApi, getGroups)
API_FUNCTION_HEADER(GroupApi, getGroupPublicKey)
API_FUNCTION_HEADER(GroupApi, setGroupVisibility)
API_FUNCTION_HEADER(GroupApi, replaceGroupMemberKeys)
API_FUNCTION_HEADER(GroupApi, setGroupRoles)
API_FUNCTION_HEADER(GroupApi, updateGroupRules)
API_FUNCTION_HEADER(GroupApi, getGroupLog)
API_FUNCTION_HEADER(GroupApi, createSpace)
API_FUNCTION_HEADER(GroupApi, deriveSpaceId)
API_FUNCTION_HEADER(GroupApi, getSpace)
API_FUNCTION_HEADER(GroupApi, listSpaces)
API_FUNCTION_HEADER(GroupApi, deleteSpace)
API_FUNCTION_HEADER(GroupApi, addSpaceRecipients)
API_FUNCTION_HEADER(GroupApi, removeSpaceRecipients)
API_FUNCTION_HEADER(GroupApi, rotateSpaceKey)
API_FUNCTION_HEADER(GroupApi, setSpaceRoles)
API_FUNCTION_HEADER(GroupApi, updateSpaceRules)
API_FUNCTION_HEADER(GroupApi, updateSpacePublicMeta)
API_FUNCTION_HEADER(GroupApi, updateSpacePrivateMeta)
API_FUNCTION_HEADER(GroupApi, encryptInSpace)
API_FUNCTION_HEADER(GroupApi, decryptInSpace)
API_FUNCTION_HEADER(GroupApi, decryptManyInSpace)
API_FUNCTION_HEADER(GroupApi, beginFileEncryptionInSpace)
API_FUNCTION_HEADER(GroupApi, beginFileDecryptionInSpace)
API_FUNCTION_HEADER(GroupApi, beginSequenceInSpace)
API_FUNCTION_HEADER(GroupApi, openSequenceInSpace)
API_FUNCTION_HEADER(GroupApi, getSpaceSequenceOrigin)
API_FUNCTION_HEADER(GroupApi, getSequenceAuthor)
API_FUNCTION_HEADER(GroupApi, encodePath)
API_FUNCTION_HEADER(GroupApi, getSpaceLog)
API_FUNCTION_HEADER(GroupApi, abortFile)

// groupApiPtr: pointer to a created GroupApi so the module can grant/resolve group
// access, or 0 for a group-unaware instance.
void ThreadApi_newThreadApi(int taskId, int connectionPtr, int groupApiPtr);
void ThreadApi_deleteThreadApi(int taskId, int ptr);
API_FUNCTION_HEADER(ThreadApi, create)
API_FUNCTION_HEADER(ThreadApi, createThread)
API_FUNCTION_HEADER(ThreadApi, updateThread)
API_FUNCTION_HEADER(ThreadApi, deleteThread)
API_FUNCTION_HEADER(ThreadApi, getThread)
API_FUNCTION_HEADER(ThreadApi, listThreads)
API_FUNCTION_HEADER(ThreadApi, getMessage)
API_FUNCTION_HEADER(ThreadApi, listMessages)
API_FUNCTION_HEADER(ThreadApi, sendMessage)
API_FUNCTION_HEADER(ThreadApi, deleteMessage)
API_FUNCTION_HEADER(ThreadApi, updateMessage)
API_FUNCTION_HEADER(ThreadApi, rotateThreadKeys)
API_FUNCTION_HEADER(ThreadApi, subscribeFor)
API_FUNCTION_HEADER(ThreadApi, unsubscribeFrom)
API_FUNCTION_HEADER(ThreadApi, buildSubscriptionQuery)

void StoreApi_newStoreApi(int taskId, int connectionPtr, int groupApiPtr);
void StoreApi_deleteStoreApi(int taskId, int ptr);
API_FUNCTION_HEADER(StoreApi, create)
API_FUNCTION_HEADER(StoreApi, createStore)
API_FUNCTION_HEADER(StoreApi, updateStore)
API_FUNCTION_HEADER(StoreApi, deleteStore)
API_FUNCTION_HEADER(StoreApi, getStore)
API_FUNCTION_HEADER(StoreApi, listStores)
API_FUNCTION_HEADER(StoreApi, createFile)
API_FUNCTION_HEADER(StoreApi, updateFile)
API_FUNCTION_HEADER(StoreApi, updateFileMeta)
API_FUNCTION_HEADER(StoreApi, writeToFile)
API_FUNCTION_HEADER(StoreApi, deleteFile)
API_FUNCTION_HEADER(StoreApi, getFile)
API_FUNCTION_HEADER(StoreApi, listFiles)
API_FUNCTION_HEADER(StoreApi, openFile)
API_FUNCTION_HEADER(StoreApi, readFromFile)
API_FUNCTION_HEADER(StoreApi, seekInFile)
API_FUNCTION_HEADER(StoreApi, closeFile)
API_FUNCTION_HEADER(StoreApi, syncFile)
API_FUNCTION_HEADER(StoreApi, rotateStoreKeys)
API_FUNCTION_HEADER(StoreApi, subscribeFor)
API_FUNCTION_HEADER(StoreApi, unsubscribeFrom)
API_FUNCTION_HEADER(StoreApi, buildSubscriptionQuery)

void InboxApi_newInboxApi(int taskId, int connectionPtr, int threadApiPtr, int storeApiPtr, int groupApiPtr);
void InboxApi_deleteInboxApi(int taskId, int ptr);
API_FUNCTION_HEADER(InboxApi, create)
API_FUNCTION_HEADER(InboxApi, createInbox)
API_FUNCTION_HEADER(InboxApi, updateInbox)
API_FUNCTION_HEADER(InboxApi, getInbox)
API_FUNCTION_HEADER(InboxApi, listInboxes)
API_FUNCTION_HEADER(InboxApi, getInboxPublicView)
API_FUNCTION_HEADER(InboxApi, deleteInbox)
API_FUNCTION_HEADER(InboxApi, prepareEntry)
API_FUNCTION_HEADER(InboxApi, sendEntry)
API_FUNCTION_HEADER(InboxApi, readEntry)
API_FUNCTION_HEADER(InboxApi, listEntries)
API_FUNCTION_HEADER(InboxApi, deleteEntry)
API_FUNCTION_HEADER(InboxApi, createFileHandle)
API_FUNCTION_HEADER(InboxApi, writeToFile)
API_FUNCTION_HEADER(InboxApi, openFile)
API_FUNCTION_HEADER(InboxApi, readFromFile)
API_FUNCTION_HEADER(InboxApi, seekInFile)
API_FUNCTION_HEADER(InboxApi, closeFile)
API_FUNCTION_HEADER(InboxApi, rotateInboxKeys)
API_FUNCTION_HEADER(InboxApi, subscribeFor)
API_FUNCTION_HEADER(InboxApi, unsubscribeFrom)
API_FUNCTION_HEADER(InboxApi, buildSubscriptionQuery)

void KvdbApi_newKvdbApi(int taskId, int connectionPtr, int groupApiPtr);
void KvdbApi_deleteKvdbApi(int taskId, int ptr);
API_FUNCTION_HEADER(KvdbApi, create)
API_FUNCTION_HEADER(KvdbApi, createKvdb)
API_FUNCTION_HEADER(KvdbApi, updateKvdb)
API_FUNCTION_HEADER(KvdbApi, deleteKvdb)
API_FUNCTION_HEADER(KvdbApi, getKvdb)
API_FUNCTION_HEADER(KvdbApi, listKvdbs)
API_FUNCTION_HEADER(KvdbApi, getEntry)
API_FUNCTION_HEADER(KvdbApi, hasEntry)
API_FUNCTION_HEADER(KvdbApi, listEntriesKeys)
API_FUNCTION_HEADER(KvdbApi, listEntries)
API_FUNCTION_HEADER(KvdbApi, setEntry)
API_FUNCTION_HEADER(KvdbApi, deleteEntry)
API_FUNCTION_HEADER(KvdbApi, deleteEntries)
API_FUNCTION_HEADER(KvdbApi, rotateKvdbKeys)
API_FUNCTION_HEADER(KvdbApi, subscribeFor)
API_FUNCTION_HEADER(KvdbApi, unsubscribeFrom)
API_FUNCTION_HEADER(KvdbApi, buildSubscriptionQuery)
API_FUNCTION_HEADER(KvdbApi, buildSubscriptionQueryForSelectedEntry)

void CryptoApi_newCryptoApi(int taskId);
void CryptoApi_deleteCryptoApi(int taskId, int ptr);
API_FUNCTION_HEADER(CryptoApi, create)
API_FUNCTION_HEADER(CryptoApi, signData)
API_FUNCTION_HEADER(CryptoApi, verifySignature)
API_FUNCTION_HEADER(CryptoApi, generatePrivateKey)
API_FUNCTION_HEADER(CryptoApi, derivePrivateKey)
API_FUNCTION_HEADER(CryptoApi, derivePrivateKey2)
API_FUNCTION_HEADER(CryptoApi, derivePublicKey)
API_FUNCTION_HEADER(CryptoApi, generateKeySymmetric)
API_FUNCTION_HEADER(CryptoApi, encryptDataSymmetric)
API_FUNCTION_HEADER(CryptoApi, decryptDataSymmetric)
API_FUNCTION_HEADER(CryptoApi, convertPEMKeytoWIFKey)
API_FUNCTION_HEADER(CryptoApi, generateBip39)
API_FUNCTION_HEADER(CryptoApi, fromMnemonic)
API_FUNCTION_HEADER(CryptoApi, fromEntropy)
API_FUNCTION_HEADER(CryptoApi, entropyToMnemonic)
API_FUNCTION_HEADER(CryptoApi, mnemonicToEntropy)
API_FUNCTION_HEADER(CryptoApi, mnemonicToSeed)

void EventApi_newEventApi(int taskId, int connectionPtr);
void EventApi_deleteEventApi(int taskId, int ptr);
API_FUNCTION_HEADER(EventApi, create)
API_FUNCTION_HEADER(EventApi, emitEvent)
API_FUNCTION_HEADER(EventApi, subscribeFor)
API_FUNCTION_HEADER(EventApi, unsubscribeFrom)
API_FUNCTION_HEADER(EventApi, buildSubscriptionQuery)

void ExtKey_deleteExtKey(int taskId, int ptr);
void ExtKey_fromSeed(int taskId, emscripten::val args);
void ExtKey_fromBase58(int taskId, emscripten::val args);
void ExtKey_generateRandom(int taskId, emscripten::val args);
API_FUNCTION_HEADER(ExtKey, derive)
API_FUNCTION_HEADER(ExtKey, deriveHardened)
API_FUNCTION_HEADER(ExtKey, getPrivatePartAsBase58)
API_FUNCTION_HEADER(ExtKey, getPublicPartAsBase58)
API_FUNCTION_HEADER(ExtKey, getPrivateKey)
API_FUNCTION_HEADER(ExtKey, getPublicKey)
API_FUNCTION_HEADER(ExtKey, getPrivateEncKey)
API_FUNCTION_HEADER(ExtKey, getPublicKeyAsBase58Address)
API_FUNCTION_HEADER(ExtKey, getChainCode)
API_FUNCTION_HEADER(ExtKey, verifyCompactSignatureWithHash)
API_FUNCTION_HEADER(ExtKey, isPrivate)

// void StreamApi_newWebRtcInterface(int taskId, int apiPtr);
// void StreamApi_deleteWebRtcInterface(int taskId, int ptr);
void StreamApi_newStreamApi(int taskId, int connectionPtr, int eventsPtr, int interfaceBindId, int groupApiPtr);
void StreamApi_deleteStreamApi(int taskId, int ptr);
API_FUNCTION_HEADER(StreamApi, create)
API_FUNCTION_HEADER(StreamApi, createStreamRoom)
API_FUNCTION_HEADER(StreamApi, updateStreamRoom)
API_FUNCTION_HEADER(StreamApi, deleteStreamRoom)
API_FUNCTION_HEADER(StreamApi, getStreamRoom)
API_FUNCTION_HEADER(StreamApi, listStreamRooms)
API_FUNCTION_HEADER(StreamApi, createStream)
API_FUNCTION_HEADER(StreamApi, publishStream)
API_FUNCTION_HEADER(StreamApi, updateStream)
API_FUNCTION_HEADER(StreamApi, removeStream)
API_FUNCTION_HEADER(StreamApi, joinStreamRoom)
API_FUNCTION_HEADER(StreamApi, listStreams)
API_FUNCTION_HEADER(StreamApi, listStreamRoomParticipants)
API_FUNCTION_HEADER(StreamApi, leaveStreamRoom)

API_FUNCTION_HEADER(StreamApi, createSubscriberStream)
API_FUNCTION_HEADER(StreamApi, updateSubscriberStream)
API_FUNCTION_HEADER(StreamApi, removeSubscriberStream)

API_FUNCTION_HEADER(StreamApi, rotateStreamRoomKeys)

API_FUNCTION_HEADER(StreamApi, getTurnCredentials)
API_FUNCTION_HEADER(StreamApi, subscribeFor)
API_FUNCTION_HEADER(StreamApi, unsubscribeFrom)
API_FUNCTION_HEADER(StreamApi, buildSubscriptionQuery)
API_FUNCTION_HEADER(StreamApi, trickle)
API_FUNCTION_HEADER(StreamApi, setNewOfferOnReconfigure)
API_FUNCTION_HEADER(StreamApi, encryptDataChannelMessage)
API_FUNCTION_HEADER(StreamApi, decryptDataChannelMessage)

void SearchApi_newSearchApi(int taskId, int connectionPtr, int storePtr, int kvdbPtr, int lockPtr);
void SearchApi_deleteSearchApi(int taskId, int ptr);
API_FUNCTION_HEADER(SearchApi, create)
API_FUNCTION_HEADER(SearchApi, createSearchIndex)
API_FUNCTION_HEADER(SearchApi, updateSearchIndex)
API_FUNCTION_HEADER(SearchApi, rotateSearchIndexKeys)
API_FUNCTION_HEADER(SearchApi, deleteSearchIndex)
API_FUNCTION_HEADER(SearchApi, deleteSearchIndex)
API_FUNCTION_HEADER(SearchApi, getSearchIndex)
API_FUNCTION_HEADER(SearchApi, listSearchIndexes)
API_FUNCTION_HEADER(SearchApi, openSearchIndex)
API_FUNCTION_HEADER(SearchApi, closeSearchIndex)
API_FUNCTION_HEADER(SearchApi, addDocument)
API_FUNCTION_HEADER(SearchApi, updateDocument)
API_FUNCTION_HEADER(SearchApi, deleteDocument)
API_FUNCTION_HEADER(SearchApi, getDocument)
API_FUNCTION_HEADER(SearchApi, listDocuments)
API_FUNCTION_HEADER(SearchApi, searchDocuments)
API_FUNCTION_HEADER(SearchApi, beginTransaction)
API_FUNCTION_HEADER(SearchApi, commit)
API_FUNCTION_HEADER(SearchApi, rollback)
API_FUNCTION_HEADER(SearchApi, optimizeSearchIndex)

void LockApi_newLockApi(int taskId, int connectionPtr);
void LockApi_deleteLockApi(int taskId, int ptr);
API_FUNCTION_HEADER(LockApi, create)
API_FUNCTION_HEADER(LockApi, lock)
API_FUNCTION_HEADER(LockApi, unlock)
API_FUNCTION_HEADER(LockApi, checkReservedLock)

}  // namespace api
}  // namespace webendpoint
}  // namespace privmx

#endif  // _PRIVMXLIB_WEBENDPOINT_ENDPOINT_HPP_
