/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { BaseApi } from "./BaseApi.js";
import { SearchApiNative } from "../native/SearchApiNative.js";
import { ContainerPolicy, GroupGrantWithKey, IndexDetail, IndexMode, PagingList, PagingQuery, SearchIndex, UserWithPubKey, Document } from "../Types.js";

/**
 * Full-text search over end-to-end encrypted documents.
 *
 * A server holding ciphertext cannot run your query. A Search Index keeps the
 * index where the plaintext already is. The Bridge stores it encrypted, your app
 * opens it in the browser and changes it as documents come and go, and queries
 * are answered on the device.
 *
 * Opening an Index downloads nothing. The engine reads the fragments a query
 * needs, at byte offsets, and writes back the parts it changed, so an Index far
 * larger than memory still works.
 *
 * An Index is a container like any other: same `users` and `managers`, same
 * `groups` grant, same `staleGroups`. After a Group loses a member the next
 * write re-keys the Index by itself, and {@link rotateSearchIndexKeys} is there
 * for when you want it current sooner. Get one from a connection:
 * `await connection.getSearchApi()`.
 *
 * ## Workflow
 *
 * {@link createSearchIndex} once, then per session
 * {@link openSearchIndex} → {@link addDocument} / {@link searchDocuments} →
 * {@link closeSearchIndex}.
 *
 * ```ts
 * const handle = await search.openSearchIndex(indexId);
 * await search.addDocument(handle, messageId, "the invoice was rewritten");
 *
 * const hits = await search.searchDocuments(handle, "invoice", pagingQuery);
 * // hits.readItems[].name is what you indexed under - a message id, a file id…
 *
 * await search.closeSearchIndex(handle);
 * ```
 *
 * `IndexMode.WITH_CONTENT` keeps the text inside the Index so results can carry
 * it; `WITHOUT_CONTENT` keeps only what is needed to match, for when the content
 * already lives in a Thread or Store and `name` is the pointer to it.
 *
 * ## Commit as few times as you can
 *
 * Each commit writes the changed fragments and syncs them, so a commit per
 * document costs a round of network writes per document. Batch them:
 *
 * ```ts
 * await search.beginTransaction(handle);
 * for (const m of batch) await search.addDocument(handle, m.id, m.text);
 * await search.commit(handle);      // one upload; {@link rollback} discards instead
 * ```
 *
 * A document is findable by other members only once the commit lands.
 *
 * ## One open handle per Index
 *
 * Two open handles on the same Index leave it empty for whoever holds the older
 * one. Close the previous handle before opening another.
 *
 * All methods reject with `NativeError` on server/crypto errors and throw
 * `Error` when the underlying connection has been closed.
 */
export class SearchApi extends BaseApi {
  /**
   * Created by EndpointFactory - never constructed by SDK users.
   * @internal
   */
  constructor(private native: SearchApiNative, ptr: number) {
    super(ptr);
  }

  /**
   * Creates a new Search Index in a given Context.
   * 
    * @param {string} contextId ID of the Context to create the Index in
    * @param {UserWithPubKey[]} users vector of UserWithPubKey structs which indicates who will have access to the created Index
    * @param {UserWithPubKey[]} managers vector of UserWithPubKey structs which indicates who will have access (and management rights) to the created Index
    * @param {Uint8Array} publicMeta public (unencrypted) metadata
    * @param {Uint8Array} privateMeta private (encrypted) metadata
    * @param {IndexMode} mode The operating mode of the Index, defining how document content is handled.
    * @param {ContainerPolicy} policies Index's policies, applied to both containers backing it.
    *   `item.update` and `item.delete` default to "user" here (every member can write to the Index,
    *   change or remove any document); pass them to restrict writing, e.g. to "manager"
    * @param {GroupGrantWithKey[]} [groups] Groups granted access to the Index in
    *   addition to `users`/`managers`; take `groupPubKey`/`groupEpoch` from
    *   {@link GroupApi.getGroup}
    * @param {IndexDetail} [detail] what the Index records about term positions, fixed for its lifetime;
    *   {@link IndexDetail.FULL} by default
    * @returns {string} ID of the created Search Index
   */
  async createSearchIndex(
    contextId: string,
    users: UserWithPubKey[],
    managers: UserWithPubKey[],
    publicMeta: Uint8Array,
    privateMeta: Uint8Array,
    mode: IndexMode,
    policies?: ContainerPolicy,
    groups: GroupGrantWithKey[] = [],
    detail: IndexDetail = IndexDetail.FULL
  ): Promise<string> {
    return this.native.createSearchIndex(this.servicePtr, [
        contextId,
        users,
        managers,
        publicMeta,
        privateMeta,
        mode,
        policies,
        groups,
        detail
    ]);
  }

  /**
   * Updates an existing Search Index.
   * 
     * @param {string} indexId ID of the Index to update
     * @param {UserWithPubKey[]} users vector of UserWithPubKey structs which indicates who will have access to the Index
     * @param {UserWithPubKey[]} managers vector of UserWithPubKey structs which indicates who will have access (and management rights) to the Index
     * @param {Uint8Array} publicMeta public (unencrypted) metadata
     * @param {Uint8Array} privateMeta private (encrypted) metadata
     * @param {number} version current version of the updated Index
     * @param {boolean} force force update (without checking version)
     * @param {boolean} forceGenerateNewKey force to regenerate a key for the Index
     * @param {ContainerPolicy} policies Index's policies; left unset, the stored ones stay. A policy
     *   passed gets the same `item.update`/`item.delete` defaults as {@link createSearchIndex}, and
     *   passing one at all needs the updatePolicy right
     * @param {GroupGrantWithKey[]} [groups] full replacement list of Groups
     *   granted access; Groups missing from this list lose access
     * @returns {Promise<void>} resolves when the Index has been updated on the server
   */
  async updateSearchIndex(
    indexId: string,
    users: UserWithPubKey[],
    managers: UserWithPubKey[],
    publicMeta: Uint8Array,
    privateMeta: Uint8Array,
    version: number,
    force: boolean,
    forceGenerateNewKey: boolean,
    policies?: ContainerPolicy,
    groups: GroupGrantWithKey[] = []
  ): Promise<void> {
    return this.native.updateSearchIndex(this.servicePtr, [
        indexId,
        users,
        managers,
        publicMeta,
        privateMeta,
        version,
        force,
        forceGenerateNewKey,
        policies,
        groups
    ]);
  }

  /**
   * Re-wraps the Index's key for its current members and grantee Groups, without
   * changing its data or membership.
   *
   * Use it after a member leaves a Group granted access to this Index. That
   * Group's key epoch advances and `SearchIndex.staleGroups` names it until the
   * Index carries the new one.
   *
   * The next write re-keys it on its own, so this call is for getting there
   * first, or for the case where a write reports that its automatic re-key was
   * refused.
   *
   * @param {string} indexId ID of the Index to re-key
   * @param {UserWithPubKey[]} users current member list
   * @param {UserWithPubKey[]} managers current manager list
   * @param {number} version current Index version, from `SearchIndex.version`
   * @param {boolean} force `true` skips the `version` check
   * @param {GroupGrantWithKey[]} [groups] grantee Groups with their *current*
   *   `groupPubKey`/`groupEpoch`, from {@link GroupApi.getGroup}; omit to read
   *   them from the Index itself
   * @returns {Promise<void>} resolves when the Index's key has been re-wrapped
   */
  async rotateSearchIndexKeys(
    indexId: string,
    users: UserWithPubKey[],
    managers: UserWithPubKey[],
    version: number,
    force: boolean,
    groups: GroupGrantWithKey[] = []
  ): Promise<void> {
    return this.native.rotateSearchIndexKeys(this.servicePtr, [
        indexId,
        users,
        managers,
        version,
        force,
        groups
    ]);
  }

  /**
   * Deletes a Search Index by given Index ID.
   * 
   * @param {string} indexId ID of the Index to delete
   * @returns {Promise<void>} resolves when the searchIndex has been removed from the server
   */
  async deleteSearchIndex(
    indexId: string
  ): Promise<void> {
     return this.native.deleteSearchIndex(this.servicePtr, [
        indexId
     ]);
  };

  /**
   * Gets a Search Index by given Index ID.
   * 
   * @param {string} indexId ID of the Index to get
   * @returns {SearchIndex} SearchIndex struct containing info about the Index
   */
  async getSearchIndex(
    indexId: string
  ): Promise<SearchIndex> {
     return this.native.getSearchIndex(this.servicePtr, [
        indexId
     ]);
  };

  /**
   * Gets a list of Search Indexes in given Context.
   * 
   * @param {string} contextId ID of the Context to get the Indexes from
   * @param {PagingQuery} pagingQuery struct with list query parameters
   * @returns {PagingList<SearchIndex>} struct containing a list of Search Indexes
   */
  async listSearchIndexes(
    contextId: string,
    pagingQuery: PagingQuery
  ): Promise<PagingList<SearchIndex>> {
     return this.native.listSearchIndexes(this.servicePtr, [
        contextId,
        pagingQuery
     ]);
  };

  /**
   * Opens a Search Index for use and returns a handle.
   * 
   * @param {string} indexId ID of the Index to open
   * @returns {number} Handle to the opened Search Index
   */
  async openSearchIndex(
    indexId: string
  ): Promise<number> {
     return this.native.openSearchIndex(this.servicePtr, [
        indexId
     ]);
  };

  /**
   * Closes the Search Index associated with the given handle.
   * 
   * @param {number} indexHandle Handle of the Search Index to close
   * @returns {Promise<void>} resolves when the Search Index is closed
   */
  async closeSearchIndex(
    indexHandle: number
  ): Promise<void> {
     return this.native.closeSearchIndex(this.servicePtr, [
        indexHandle
     ]);
  };

  /**
    * Adds a new document to the Search Index. The Index is one shared file, so its
    * `item.update` policy decides who may call this, not `item.create`.
    *
    * @param {number} indexHandle Handle of the Index to add the document to
    * @param {string} name name of the document
    * @param {string} content content of the document
    * @returns {number} ID of the newly added document
   */
  async addDocument(
    indexHandle: number,
    name: string,
    content: string
  ): Promise<number> {
     return this.native.addDocument(this.servicePtr, [
        indexHandle,
        name,
        content
     ]);
  };

  /**
   * Updates an existing document in the Search Index. Governed by the Index's
   * `item.update` policy, which covers every document, not just this one.
   * 
   * @param {number} indexHandle Handle of the Index containing the document
   * @param {Document} document Document struct with data for update
   * @returns {Promise<void>} resolves when the document content has been replaced on the server
   */
  async updateDocument(
    indexHandle: number,
    document: Document
  ): Promise<void> {
     return this.native.updateDocument(this.servicePtr, [
        indexHandle,
        document
     ]);
  };

  /**
   * Deletes a document by given document ID from the Search Index. Needs the
   * Index's `item.update` and `item.delete` policies.
   * 
   * @param {number} indexHandle Handle of the Index to delete the document from
   * @param {number} documentId ID of the document to delete
   * @returns {Promise<void>} resolves when the document has been removed from the server
   */
  async deleteDocument(
    indexHandle: number,
    documentId: number
  ): Promise<void> {
     return this.native.deleteDocument(this.servicePtr, [
        indexHandle,
        documentId
     ]);
  };

  /**
   * Gets a document by given document ID from the Search Index.
   * 
   * @param {number} indexHandle Handle of the Index containing the document
   * @param {number} documentId ID of the document to get
   * @returns {Document} Document struct containing the document data
   */
  async getDocument(
    indexHandle: number,
    documentId: number
  ): Promise<Document> {
     return this.native.getDocument(this.servicePtr, [
        indexHandle,
        documentId
     ]);
  };

  /**
   * Gets a list of documents (e.g., messages, threads, or custom documents) from a Search Index.
   * 
   * @param {string} indexHandle Handle of the Index containing documents
   * @param {PagingQuery} pagingQuery list query parameters. Documents come ordered by `documentId`
   *   in `sortOrder` (`sortBy` may only name `documentId`); `queryAsJson` is ignored. `lastId` is the
   *   document the page starts after; `skip` applies on top and `totalAvailable` counts what follows it
   * @param {boolean} [withTotal] `true` also counts the documents into `totalAvailable`, which reads a page per few
   *   hundred documents across the whole Index; `false`, the default, skips it and `totalAvailable` is -1
   * @returns {PagingList<Document>} struct containing a list of documents
   */
  async listDocuments(
    indexHandle: number,
    pagingQuery: PagingQuery,
    withTotal: boolean = false
  ): Promise<PagingList<Document>> {
     return this.native.listDocuments(this.servicePtr, [
        indexHandle,
        pagingQuery,
        withTotal
     ]);
  };

  /**
   * Searches for documents in the Index.
   * 
   * @param {number} indexHandle Handle of the Index to search
   * @param {string} searchQuery Search query
   * @param {PagingQuery} pagingQuery list query parameters, as for {@link listDocuments}. `sortBy:
   *   "relevance"` orders by BM25 match ("desc": best first) and pages with `skip`/`limit` only:
   *   with `lastId` it throws `SearchErrorCode.LAST_ID_WITH_RELEVANCE`
   * @param {boolean} [withTotal] `false` skips counting all matches, which for a common term reads about twice the
   *   pages of the returned page; `totalAvailable` is then -1. `true` by default
   * @returns {PagingList<Document>} struct containing a list of matching Documents
   */
  async searchDocuments(
    indexHandle: number,
    searchQuery: string,
    pagingQuery: PagingQuery,
    withTotal: boolean = true
  ): Promise<PagingList<Document>> {
     return this.native.searchDocuments(this.servicePtr, [
        indexHandle,
        searchQuery,
        pagingQuery,
        withTotal
     ]);
  };

  /**
   * Merges the Index's internal segments into one, so later searches read fewer pages. It works in small steps,
   * each a transaction of its own, so other members are never locked out for long; still, it reads and rewrites the
   * whole Index: call it where the Index is already cached (after a run of writes, or when idle), not on a device
   * that has just opened it.
   *
   * @param {number} indexHandle Handle of the Index to optimize
   * @returns {Promise<void>} resolves when every segment has been merged
   */
  async optimizeSearchIndex(
    indexHandle: number
  ): Promise<void> {
     return this.native.optimizeSearchIndex(this.servicePtr, [
        indexHandle
     ]);
  };

  /**
   * Opens a transaction on the Search Index.
   *
   * @param {number} indexHandle Handle of the Index to begin the transaction on
   * @returns {Promise<void>} resolves when the transaction has begun
   */
  async beginTransaction(
    indexHandle: number
  ): Promise<void> {
     return this.native.beginTransaction(this.servicePtr, [
        indexHandle
     ]);
  };

  /**
   * Commits the open transaction, writing the changed fragments back.
   *
   * @param {number} indexHandle Handle of the Index to commit the transaction on
   * @returns {Promise<void>} resolves when the transaction has been committed
   */
  async commit(
    indexHandle: number
  ): Promise<void> {
     return this.native.commit(this.servicePtr, [
        indexHandle
     ]);
  };

  /**
   * Rolls back the active transaction on the Search Index.
   *
   * @param {number} indexHandle Handle of the Index to roll back the transaction on
   * @returns {Promise<void>} resolves when the transaction has been rolled back
   */
  async rollback(
    indexHandle: number
  ): Promise<void> {
     return this.native.rollback(this.servicePtr, [
        indexHandle
     ]);
  };
}