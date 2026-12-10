# PrivMX Web Endpoint

> End-to-end encrypted messaging, file storage, and real-time media in the
> browser, powered by a C++ cryptography core compiled to WebAssembly.

[![npm](https://img.shields.io/npm/v/@simplito/privmx-webendpoint.svg)](https://www.npmjs.com/package/@simplito/privmx-webendpoint)
[![types](https://img.shields.io/badge/types-included-3178c6.svg)](#)
[![module](https://img.shields.io/badge/module-ESM-f7df1e.svg)](#packaging)
[![license](https://img.shields.io/badge/license-PrivMX%20Free-blue.svg)](#license)

**[Getting Started](https://docs.privmx.dev/docs/latest/start/installation?lang=js)** ·
**[API Reference](https://docs.privmx.dev/docs/latest/reference/webendpoint/core/connection)** ·
**[PrivMX Bridge docs](https://docs.privmx.dev/docs/latest/start/privmx-bridge)**

This SDK connects your browser app to a **PrivMX Bridge**. Your app encrypts and
decrypts everything on the device. The Bridge only ever holds ciphertext.

Two ideas carry the whole library:

- **A Group is who you share with.** It is a list of people with a key of its own.
  You can encrypt data for a Group directly, or give the Group access to a
  container.
- **A container is what you share.** Threads, Stores, Inboxes, KVDBs, Search
  Indexes and Stream Rooms come ready to use. Pick the one that fits your data
  and give it to a Group.

This README walks through both, in that order.

### Quick look

```ts
import { Endpoint, IndexedDbDeviceStore, id, setupAuto } from "@simplito/privmx-webendpoint";

// Load the WASM core. The device store keeps what was verified across reloads.
await setupAuto({ deviceStore: new IndexedDbDeviceStore() });
const conn = await Endpoint.connect(privateKey, solutionId, bridgeUrl);   // gets the pin store

// A Group is named by the thing it serves: here, one note of your app.
const groups = await conn.createGroupClient(contextId);
const note   = await groups.create(["my-app", "note", id(noteId)], [
    { user: alice, role: "manager" },
    { user: bob, role: "user" },
]);
// Store note.createdBy with your record: every device opens the Group with it.

// A Group can encrypt on its own. No container needed. The envelope is bound to
// where the value lives in your data, and a read says whose writing it expects.
const sealed = await note.encrypt(["body"], new TextEncoder().encode("ship it"));
const opened = await note.decrypt(["body"], sealed, { expectedAuthor: "alice" });
```

**You need** a browser page with cross-origin isolation (see
[Before you start](#before-you-start)) and a running
[PrivMX Bridge](https://docs.privmx.dev/docs/latest/start/privmx-bridge). This
SDK runs in browsers only.

---

## Contents

- [How it works](#how-it-works)
- [Installation](#installation)
- [Before you start](#before-you-start)
- [Working with Groups](#working-with-groups)
  - [1. Make a Group](#1-make-a-group)
  - [2. Add and remove people](#2-add-and-remove-people)
  - [3. Encrypt something for a Group](#3-encrypt-something-for-a-group)
  - [4. Files of any size](#4-files-of-any-size)
  - [5. Senders with no account](#5-senders-with-no-account)
  - [6. Live notifications](#6-live-notifications)
  - [7. Groups by the entity they serve](#7-groups-by-the-entity-they-serve)
  - [Breaking changes: roles and rules on the Bridge](#breaking-changes-roles-and-rules-on-the-bridge)
- [What's included](#whats-included)
- [Search over encrypted data](#search-over-encrypted-data)
- [Live audio and video](#live-audio-and-video)
- [Small helpers](#small-helpers)
- [Examples](#examples)
- [Loading the WASM assets](#loading-the-wasm-assets)
- [Common tasks](#common-tasks)
- [Receiving events](#receiving-events)
- [Error handling](#error-handling)
- [Logging](#logging)
- [Lifecycle](#lifecycle)
- [Production checklist](#production-checklist)
- [Packaging](#packaging)
- [Building from source](#building-from-source)
- [Testing](#testing)
- [License](#license)

---

## How it works

<img src="docs/diagrams/pipeline.svg" alt="Your app calls the typed TS API, which calls the WASM crypto core on worker threads. Only ciphertext leaves the browser for the PrivMX Bridge." width="100%">

Your app encrypts data before it touches the network. Your private key signs you
in and opens your data on the device, and it stays there. The Bridge sees
ciphertext and nothing else.

Start with **`Endpoint`** (`setup` or `setupAuto`, then `connect` or
`connectPublic`). Take the APIs you need off the connection:
`getGroupApi()`, `getThreadApi()`, `getStoreApi()`, `getInboxApi()`,
`getKvdbApi()`, `getSearchApi()`, `getStreamApi()`, `getEventManager()`.

Two words you will meet right away:

- **Solution / Context.** Scopes you create in the Bridge admin panel. A Context
  is the workspace holding your users, Groups and containers.
- **`publicMeta` and `privateMeta`.** Most objects carry two metadata blobs. The
  server can read `publicMeta`, so keep secrets out of it. Your app encrypts
  `privateMeta`, and payloads are always encrypted. Both are raw `Uint8Array`,
  and the usual thing to put in them is a JSON string, so the SDK ships
  `serializeObject` / `deserializeObject` for exactly that (see
  [Small helpers](#small-helpers)).

### Listing, paging and filtering

Every `list*` call takes the same `PagingQuery`: `skip`, `limit` (100 max),
`sortOrder`, and optionally `sortBy`, `lastId` and `queryAsJson`. Prefer `lastId`
over `skip` on long lists, because it does not shift when somebody writes while
you page.

`queryAsJson` filters **on `publicMeta` only** - it is the one part of an object
the server can read, so it is the one part it can filter on. Decide what belongs
there when you design the object, not when you need the query:

```ts
const page = await threads.listMessages(threadId, {
    skip: 0, limit: 50, sortOrder: "desc",
    queryAsJson: JSON.stringify({
        kind: "invoice",                        // a field of your publicMeta
        "meta.amount": { $gt: 1000 },           // dot notation for nested fields
        "#creator": "alice",                    // built-in fields take a #
    }),
});
```

`$gt`/`$gte`/`$lt`/`$lte`/`$eq`/`$ne`, `$in`/`$nin`, `$startsWith`/`$endsWith`/
`$contains` and `$and`/`$or`/`$nor` are available. The full list, the built-in
`#` fields and the cursor rules are in
[Queries and pagination](https://docs.privmx.dev/docs/latest/start/pagination).

---

## Installation

```bash
npm install @simplito/privmx-webendpoint
```

You also need a running **PrivMX Bridge**. The quickest way to get one is the
Dockerised CLI, which pulls the images and generates the keys and a Context for
you:

```bash
git clone https://github.com/simplito/privmx-bridge-docker
cd privmx-bridge-docker
./setup.sh
```

It prints a Bridge URL, a Solution ID, a Context ID, and a **management API key**
(`apiKeyId` and `apiKeySecret`) that stays on **your** server. The full
walkthrough, including the Streams module and a non-Docker install, is in
[Bridge installation](https://docs.privmx.dev/docs/latest/start/installation);
[What is PrivMX Bridge](https://docs.privmx.dev/docs/latest/start/privmx-bridge)
explains what it does.

---

## Before you start

Four things have to be in place.

**1. Cross-origin isolation.** The core uses `SharedArrayBuffer`, which browsers
only allow on an isolated page. Serve these two headers:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

In Vite that takes a five-line dev-server plugin. See
[`example/vite/vite.config.ts`](example/vite/vite.config.ts), and serve the same
headers in production.

**2. The WASM core.** `setupAuto()` finds the assets inside the installed
package, so you copy nothing into `public/`:

```ts
import { setupAuto } from "@simplito/privmx-webendpoint";
await setupAuto();                       // once, before anything else
```

If your bundler cannot resolve package assets, copy them yourself and call
`Endpoint.setup({ assetsBasePath: "/privmx" })`. See
[Loading the WASM assets](#loading-the-wasm-assets).

**3. A key, and a server that vouches for it.** Your app makes the private key
in the browser and keeps it there. Send the **public** key to your backend, which
registers it in the Context with the management API key:

```ts
import { Endpoint } from "@simplito/privmx-webendpoint";

const crypto     = await Endpoint.createCryptoApi();
const privateKey = await crypto.generatePrivateKey();       // keep it in the keychain
const pubKey     = await crypto.derivePublicKey(privateKey);

await fetch("/api/register-user", {                          // YOUR backend
    method: "POST",
    body: JSON.stringify({ userId, pubKey }),
});

const connection = await Endpoint.connect(privateKey, solutionId, bridgeUrl);
```

> That API key can administer your whole Solution, so keep it off the browser.
> [`example/vite/src/server.ts`](example/vite/src/server.ts) shows the two Bridge
> calls a backend makes: `manager/auth` and `context/addUserToContext`. It runs
> inside the page so the examples need no server process, and it says so at the
> top of the file.

**4. A pin store, and who vouches for keys.** Pass a `deviceStore` to `setupAuto`
(or `Endpoint.setup`): every connection then gets it as its pin store. Right after
connecting, before any Group API, decide who vouches for your users' keys: your server (`setUserVerifier`) or the
user on first contact (`useKeyContinuity`). Every Group check that names a user
(`createdBy`, `expectedAuthor`, `immutableMembers`) trusts this answer; without
one, PrivMX Bridge decides which key belongs to which user.

```ts
import { IndexedDbDeviceStore, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({ deviceStore: new IndexedDbDeviceStore() });
// ... connect ...
await connection.setUserVerifier({
    verify: async (requests) => askYourServer(requests),   // one boolean per request
});
// or, with no server of your own: await connection.useKeyContinuity();
```

With key continuity, the pin store also keeps the key accepted for each user, so
a key that changed while the app was closed is still refused. To keep the pins
somewhere else, call `connection.setPinStore(store)` right after connecting
instead: it throws once a Group API exists.

The rest of this README assumes `connection` is that Connection and `me` is
`{ userId, pubKey }`.

---

## Working with Groups

A **Group** is a list of people in a Context, with a key of its own. It does two
jobs. You give it access to containers, and you encrypt data for it directly.

<img src="docs/diagrams/groups.svg" alt="Members belong to one Group. The Group is granted to a Thread, a Store, a Search Index and a Stream Room, so you edit membership in one place." width="100%">

Read this section even if you already know which container you want.
Everything in the next one takes a Group.

Sections 1 to 6 use `GroupApi`, the low layer, which names a Group by its ID.
In an app, name Groups by the thing they serve instead, with `GroupClient`:
start with [7. Groups by the entity they serve](#7-groups-by-the-entity-they-serve).

### 1. Make a Group

```ts
const groups = await connection.getGroupApi();

const groupId = await groups.createGroup(
    contextId,
    [bob],                                               // users    (UserWithPubKey[])
    [alice],                                             // managers (can change the roster)
    new TextEncoder().encode(JSON.stringify({ name: "Design" })),   // publicMeta, readable
    new Uint8Array(),                                    // privateMeta, encrypted
);

const group = await groups.getGroup(groupId);
if (group.error) throw new Error("the Group did not verify");             // the roster would be the Bridge's word
console.log(group.keyVersion, group.users, group.managers); // 1, ["bob"], ["alice"]
```

`users` and `managers` are two separate lists: put each member in one of them.
The roster is both lists together.

`getGroup` also gives you `groupPubKey`, the Group's public key. You need it to
grant the Group to a container, and to let outsiders encrypt for it.

`listGroups(contextId, pagingQuery)` lists them. A listing page carries no roster and no
metadata, because your app decrypted nothing to build it, so read your tag from
`getGroup`. Its `creator` is the Bridge's word too: check a creator with
`getGroup` or `getGroupPublicKey`, which verify it.

### 2. Add and remove people

Adding somebody costs nothing elsewhere. The key version stays put, no container
re-keys, and the newcomer reads what the Group wrote before they joined.

```ts
await groups.addGroupMembers(groupId, [
    { user: { userId: "dana", pubKey: danaPubKey }, role: "user" },
    { user: { userId: "erin", pubKey: erinPubKey }, role: "manager" },
]);
```

Removing somebody moves the Group to a new key version. That is what locks the
leaver out:

```ts
await groups.removeGroupMembers(groupId, ["bob", "carol"]);   // one bump for both
```

The key version moves once per call, not once per person, so remove everybody in
one call. Three things follow from a removal:

- **The Group's public key changes.** So does it after `rotateGroupKey` and
  `replaceGroupMemberKeys`, so read `groupPubKey` again with `getGroup` (or let
  `grantFor` do it) before you hand out a new grant or link.
- **Containers repair themselves.** They list the Group in `staleGroups` until
  the next write re-keys them. Nothing to re-key by hand.
- **Open sessions are not cut off.** A member who is still connected keeps
  reading with the key their session already holds, a fresh session does not.
  Close the session too if you need the live case shut.

Removal cost grows with the *logarithm* of the Group size, so Groups of a few
thousand people are fine. For which key versions stay readable and for whom, see
the [API reference](https://docs.privmx.dev/docs/latest/reference/webendpoint/core/connection).

**Roles, rules, and a member whose key changed.** A role is not a key, so
changing one moves nothing anybody reads with:

```ts
await groups.setGroupRoles(groupId, [{ userId: "dana", role: "manager" }]);

// Who may do what. Here: any member adds members.
await groups.updateGroupRules(groupId, { addMembers: "members" });
```

There are eight rules. Each is `"managers"`, `"members"` or `"nobody"`; roles and rules are
kept and enforced by the Bridge, not signed (see the trust model in the `GroupApi` reference).
Pass them to `createGroup` too (`GroupClient.create` also takes the
presets `"team"`, all defaults, and `"open"`, where members add members):

| Rule | Allows | Default |
|---|---|---|
| `addMembers` | adding members | managers |
| `removeMembers` | removing members | managers |
| `replaceMemberKeys` | `replaceGroupMemberKeys` | managers |
| `changeRoles` | granting or revoking the manager role | managers |
| `changeRules` | `updateGroupRules` | managers |
| `changeVisibility` | `setGroupVisibility` | managers |
| `editPublicMeta` | `updateGroupPublicMeta` | managers |
| `editPrivateMeta` | `updateGroupPrivateMeta` | managers |

An operation needs every rule it touches: adding or removing a **manager** also
needs `changeRoles`. Some things have no rule: any member may rotate the key
and renew their own leaf, nobody removes themselves (another member does), and a
Group with managers always keeps at least one. `createImmutable` sets
`addMembers`, `removeMembers`, `changeRoles` and `changeRules` to `"nobody"`; as
rules are the Bridge's, `open(subject, { immutableMembers })` is what checks the
signed roster.

A member who lost the Group's current key can still remove someone, but that
abandons the Group's history for everyone and needs `changeRules`,
`editPublicMeta` and `editPrivateMeta` beside `removeMembers` (or beside
`changeRoles` too, when the one removed is a manager). Without them the
call is refused: recover the key (`renewIdentity`) or leave it to another member.

Every membership and key change above is a signed statement, and `getGroupLog`
returns them all, verified from the Group's creation. Role and rule changes are
not in it.

```ts
const { readItems } = await groups.getGroupLog(groupId, { skip: 0, limit: 20, sortOrder: "desc" });
for (const entry of readItems) console.log(entry.seq, entry.kind, entry.author);
```

When a member's identity key is replaced, they are still on the roster but can
open nothing. With the old key at hand they fix it themselves, once, on
connecting; without it, somebody else lets them back in:

```ts
// The member, old key still at hand:
await connection.renewIdentity(previousPrivKeyWif);

// Somebody else, after checking the new key really is Dana's:
await groups.replaceGroupMemberKeys(groupId, ["dana"]);   // a new key version; Dana keeps her seat
```

The replacement wraps to the key the Context lists for Dana now, so whether that key
is hers is your `UserVerifierInterface`'s answer. With no service to ask, a
connection can keep to key continuity instead: it remembers the first key it
sees each user with and refuses any other until told the change is genuine.

```ts
await connection.useKeyContinuity();                  // right after connecting
await connection.acceptKeyChange(contextId, "dana", danaOldPubKey, danaPubKey);
```

Envelopes are checked as of now: once a key is retired (by `acceptKeyChange` or
`renewIdentity`), whatever was signed with it is refused, so re-encrypt what
must stay readable before the change.

### 3. Encrypt something for a Group

You do not need a container. `encrypt` seals the bytes for the Group, signs them
with your key, and binds them to **where the value lives in your data**:

```ts
import { id } from "@simplito/privmx-webendpoint";

// A name you write in code is a string; anything that comes from data goes through id().
const place  = ["my-app", "note", id(noteId), "body"] as const;
const sealed = await groups.encrypt(groupId, place, new TextEncoder().encode("ship it"));
await myBucket.put(key, sealed);                    // your storage sees ciphertext
```

`decrypt` takes the same place, and the author you are about to show - usually
the one your server names next to the envelope:

```ts
const opened = await groups.decrypt(groupId, place, await myBucket.get(key), {
    expectedAuthor: row.authorId,
});
console.log("written by", opened.author.userId, "as", opened.author.role);   // checked
```

Three things your server could do, and what the read answers:

- **Store the envelope under another record.** The place no longer matches:
  `GroupErrorCode.ENVELOPE_WRONG_LOCATION`.
- **Name another author beside it.** `GroupErrorCode.ENVELOPE_WRONG_AUTHOR`.
- **Hand over what somebody outside the Group wrote.** `decrypt` reads a member's
  envelope and nothing else: `GroupErrorCode.ENVELOPE_WRONG_KIND`.

If you show the author only from the result, pass `ANY_AUTHOR` instead of a name.
For a value that belongs to no record, pass `NO_LOCATION` as the place: it has to
be said, and it gives up the first of the three checks above.

An envelope carries its own Group id and key version, so any member can open it
later, even after the key rotates, with nothing else alongside it.

<img src="docs/diagrams/group-keys.svg" alt="The Bridge hands out group keys and tracks who is in the group. Your app seals data with that key and keeps the sealed bytes wherever it likes: your database, an S3 bucket, or a file you hand out." width="100%">

The Bridge works as a key server here. It tracks who belongs to the Group and
hands out the group key, and every copy it holds is wrapped to a member's public
key, so the Bridge cannot open one either. Your app unwraps its own copy on the
device.

After that you decide where the sealed bytes live: a Postgres column, an S3
bucket, a file the user downloads. Whoever stores them learns nothing from them.

### 4. Files of any size

`sealFile` gives you a `TransformStream`. Plaintext goes in, ciphertext comes
out, and the envelope arrives at the end. You do not need the size up front.

```ts
const sealer = groups.sealFile({ groupId, location: ["my-app", "scan", id(scanId)] });

await file.stream().pipeThrough(sealer).pipeTo(myBucket.writable(key));
await myBucket.put(`${key}.envelope`, await sealer.envelope);
```

Keep both. The ciphertext is the file. The envelope names the Group, the key
version, the author and the place, and lists the size and a digest of every
chunk, signed by the author. Without it nobody opens the file, including
members. With it, a chunk that anyone else rewrote, moved or swapped is refused
at that chunk.

Reading it back mirrors that. As with `decrypt`, you say where the file belongs
and who you expect it from:

```ts
const reader = await groups.openFile(groupId, ["my-app", "scan", id(scanId)], envelope, {
    expectedAuthor: uploadedBy,
});
const blob = await new Response(ciphertext.pipeThrough(reader.stream)).blob();

const info = await reader.info;                    // rejects if the file was cut short
console.log(info.author?.userId, info.size);
```

For a **range**, ask which ciphertext bytes hold it and fetch only those:

```ts
const r = await groups.openFile(groupId, ["my-app", "scan", id(scanId)], envelope, {
    expectedAuthor: uploadedBy,
    from: 1 << 20,
    length: 64,
});
const { offset, length } = r.cipherRange;          // for an HTTP Range request
const head = await new Response(
    myBucket.readableRange(key, offset, length!).pipeThrough(r.stream),
).text();                                          // output starts at plaintext byte 1 MiB
```

A ranged read gives up the completeness check, so `complete` comes back `false`
there. The bytes you did read are still the author's.

Streams bring backpressure with them, so a slow sink slows the reader down and a
file bigger than memory still goes through. Add progress and cancellation with
pieces the pipeline already speaks:

```ts
import { progressStream } from "@simplito/privmx-webendpoint";

await file.stream()
    .pipeThrough(progressStream((sent) => setPct(sent / file.size)))
    .pipeThrough(groups.sealFile({ groupId, location: ["my-app", "scan", id(scanId)] }))
    .pipeTo(myBucket.writable(key), { signal });
```

The chunked calls underneath (`beginFileEncryption`, `encryptFileChunk`,
`finishFileEncryption`) are still there if you want to drive them.

#### Many small items in order

For edits of a shared document, live captions or cursors, signing every item is
too slow. A **sequence** signs once, in its header, and then seals each item
under the sequence's own key with its position. Every so often (64 items by
default) the author signs a checkpoint over everything so far.

```ts
const ops = await groups.beginSequence(groupId, ["my-app", "doc", id(docId), "ops"]);
send(await groups.getSequenceHeader(ops));          // first, before the items

const { item, mark } = await groups.appendToSequence(ops, edit);
send(item);
if (mark) send(mark);                               // a checkpoint was due
```

```ts
const reading = await groups.openSequence(groupId, ["my-app", "doc", id(docId), "ops"], header, {
    expectedAuthor: authorId,
});
const { data, missing } = await groups.readSequenceItem(reading, item);
const { attestedFrom, attestedItems } = await groups.verifySequenceMark(reading, mark);
```

An item is readable at once, and at that point you know a member of the Group
made it and where it belongs. That the **author** made it you know after the
next checkpoint verifies: items `attestedFrom .. attestedItems-1` are exactly
the author's. `attestedFrom` is the count of the last checkpoint this reader
verified or resumed from (0 at the start); after a failed checkpoint, that
checkpoint's count, so the items before it stay unconfirmed. `GroupClient`'s `decryptSequence` keeps this for
you: its `verified` event carries the checkpoint's `from`/`to` and
`verifiedUpTo`, the end of the prefix confirmed with no gap. A sequence ends with its epoch: after a removal
`appendToSequence` fails with `ENVELOPE_STALE_EPOCH` and you begin a new one, so
the removed member reads nothing new.

### 5. Senders with no account

Someone outside your Context can encrypt something only the Group can open. A
tipster, a customer with a link, a form on a public page. They need the Group's
**id and public key**, both public:

```ts
import { Endpoint, id } from "@simplito/privmx-webendpoint";

// No user, no registered key, no login.
const guest       = await Endpoint.connectPublic(solutionId, bridgeUrl);
const guestGroups = await Endpoint.createGroupApi(guest);

const sealed = await guestGroups.encryptAnonymously(
    groupId, groupPubKey, ["my-app", "tip", id(tipId)],
    new TextEncoder().encode("I saw the invoices being rewritten"),
);

// Files have their own call, which says what it does.
const sealer = guestGroups.sealFileAnonymously({
    groupId, groupPubKey, location: ["my-app", "tip", id(tipId), "file"],
});
await file.stream().pipeThrough(sealer).pipeTo(myBucket.writable(key));
```

Three properties come with it:

- **Sealing calls no server.** The Bridge never learns the submission happened.
- **Nobody can attribute it.** Each call uses a throwaway keypair. Members open
  it with `decryptAnonymous`, which reports no sender; `decrypt` refuses it, so
  it is never shown as a member's.
- **The sender cannot read it back.** Only the Group can.

A guest cannot send Group notifications, which need membership. Whatever
transport carried the ciphertext carries the "something arrived" signal too.

The key in a link ages. Every removal, key rotation, or member key replacement mints a new one, and a sender holding the
old key still gets through, so a published link does not break. Hand out a fresh
one when you can: it is the key the Group is on now.

[`example/secure-intake`](example/secure-intake) is a working version of this,
built on `GroupClient`: the link carries the subject and the key from
`publicKeyOf`, the visitor encrypts with `anonymousWriter`, and the team reads
with `decryptAnonymous`.

### 6. Live notifications

`sendCustomEvent` pushes a small sealed payload to every member of the Group in
one request:

```ts
import { serializeObject } from "@simplito/privmx-webendpoint";

await groups.sendCustomEvent(groupId, "presence", serializeObject({ typing: true }));
```

Receiving, once per connection:

```ts
import {
    Types,
    createGroupCustomEventSubscription,
    deserializeObject,
} from "@simplito/privmx-webendpoint";

const events = await connection.getEventManager();
await events.subscribe([
    createGroupCustomEventSubscription({
        channel: "presence",
        selector: Types.GroupEventSelectorType.GROUP_ID,
        id: groupId,
        callbacks: [(e) => {
            if (e.data.error) return;                         // could not be opened
            showTyping(e.data.authorPubKey, deserializeObject(e.data.payload));
        }],
    }),
]);
```

Payloads cap out around 11 KB, and anyone offline misses the event. Put anything
that has to survive in a container.

---

### 7. Groups by the entity they serve

Everything above names a Group by its ID. That ID usually comes from your
server, in a row beside the record it protects, and whoever controls that row
decides which Group your user encrypts for. `GroupClient` removes the row. A
Group is named by its **subject**, the path of the entity it belongs to, and
its ID follows from that path.

```ts
const client = await conn.createGroupClient(contextId);

// A new chat: the Group under its subject. Store who created it with the row.
const chatId = crypto.randomUUID();
const chat = await client.create(
    ["chat-app", "chat", id(chatId)],
    [{ user: me, role: "manager" }, { user: dana, role: "user" }],
);
await myDb.chats.insert({ chatId, createdBy: chat.createdBy });

// Every value is bound to subject + place.
const body = await chat.encrypt(["message", id(messageId), "body"], strToUint8("Hello"));
```

Reading it, on another device:

```ts
const chat = await client.open(["chat-app", "chat", id(chatRow.chatId)], {
    createdBy: chatRow.createdBy,
});
const message = await chat.decrypt(["message", id(messageId), "body"], body, {
    expectedAuthor: row.authorId,
});
```

`createdBy` is checked against the Group's signed history. Whoever knows a
subject before its Group exists can create that Group first; `open` then fails
with `GROUP_WRONG_CREATOR` instead of handing you their Group. `open` always
checks something: `createdBy`, or `immutableMembers` for a fixed roster.
`create` gives you the value to store (`chat.createdBy`).

Pick the pair that fits the entity:

| You have | Create | Open |
|---|---|---|
| An entity (a chat, a case, a project) | `create(subject, members)` | `open(subject, { createdBy })` |
| A 1:1 chat named by its two users | `createImmutable(subject, users)` | `open(subject, { immutableMembers: userIds })` |
| No entity at all | `createUnbound(members)` | `openUnbound(groupId)` |

Never "open it, and create it if it is not there". That is how a Group someone
else made under your subject gets used.

A Group you are not in is named with its creator too, wherever something is
wrapped for it or written to it. Naming a Group by its subject reads its public
key, which a non-member sees only when the Group was created with
`{ visibleTo: "context" }` (the default, `"members"`, hides it), so create every
Group that non-members name that way:

```ts
// Billing, named by chat members who are not in it.
const billing = await client.create(
    ["chat-app", "billing"],
    [{ user: me, role: "manager" }],
    { visibleTo: "context" },
);
const billingOwnerId = billing.createdBy;

// One note, also readable by billing.
await chat.encrypt(["note", id(noteId)], strToUint8("Invoice sent"), {
    alsoFor: [{ subject: ["chat-app", "billing"], createdBy: billingOwnerId }],
});

// A writer that is not a member: it can write, and read nothing back.
// The chat Group has to be visible to the Context for this, and for billing's read below.
const outsider = await client.openAsOutsider({
    subject: ["chat-app", "chat", id(chatRow.chatId)],
    createdBy: chatRow.createdBy,
});
await outsider.encrypt(["lab", id(noteId)], strToUint8("CRP 3.1"));
```

Billing reads the note it got through `alsoFor` with `decryptShared`, naming the
author's Group with its creator, as everywhere else:

```ts
const shared = await client.decryptShared(
    { subject: ["chat-app", "chat", id(chatRow.chatId)], createdBy: chatRow.createdBy },
    ["note", id(noteId)],
    sealedNote,
    { expectedAuthor: row.authorId },
);
if (!shared.senderIsMember) throw new Error("the sender is not confirmed as a member");
// false here: decryptShared refuses a Group you cannot see, so null comes only from a Group hidden meanwhile
```

Files go through the Group as streams, and members hear about new data through
signals, which arrive only when they opened and verified:

```ts
const sealer = chat.encryptFile(["scan", id(scanId)]);    // a sealer at once
await file.stream().pipeThrough(sealer).pipeTo(myBucket.upload(scanId));
await myDb.scans.insert({ scanId, envelope: await sealer.envelope });

const stop = await chat.onSignal("presence", (signal) => {
    showPresence(signal.senderPubKey, signal.data);   // claimedUserId is the Bridge's word: map the key yourself
});
```

#### One key for several Groups

`alsoFor` wraps a value's key once per reader, for every value. When the same
Groups read the same records all the time, a **Space** wraps one key for them
once, and writing a value wraps nothing. Create each team with
`{ visibleTo: "context" }`: whoever names a team by its subject without being
in it (here, sales naming support) has to see its public key.

```ts
const sales = await client.create(["crm", "team", id(salesId)], [{ user: me, role: "manager" }], {
    visibleTo: "context",
});
// Support, created by its lead the same way, on the lead's device.
const space = await client.createSpace(["crm", "project", id(projectId)], [
    { subject: ["crm", "team", id(salesId)], createdBy: sales.createdBy, role: "manager" },
    { subject: ["crm", "team", id(supportId)], createdBy: supportLeadId, role: "user" },
]);
const sealedNote = await space.encrypt(["note", id(noteId)], strToUint8("Call the client"));

const opened = await space.decrypt(["note", id(noteId)], sealedNote, { expectedAuthor: row.authorId });
if (!opened.origin.authorAccess) {   // false, or null when you cannot see the author's Group
    throw new Error("written by someone whose access is not confirmed");
}
```

Check `authorAccess`. Someone removed from a team still holds the Space's key
until it is replaced, so the key alone does not say the author had access. A
file read from a Space reports it too, on `info` (`(await reader.info).authorAccess`),
and a sequence on `spaceOrigin`. The
Bridge marks the Space as stale after such a removal and the next write
replaces the key first. To close the window at once, call `space.rotateKey()`
right after the removal.

`space.onChange(callback)` tells you when that happens, or anything else about
the Space moves (`event.data.changeKind`: `keyStale`, `keyRotated`,
`recipientsAdded`, `recipientsRemoved`, `metaUpdated`, `rolesChanged`,
`rulesUpdated`, `deleted`). The event is the Bridge's word; `space.state()`
after it reads and verifies.

A Space has eight rules, kept and enforced by the Bridge as a Group's are. Each
is `"managers"`, `"members"` or `"nobody"`:

| Rule | Allows | Default |
|---|---|---|
| `addGroupRecipients` | adding a recipient Group | managers |
| `addUserRecipients` | adding a recipient user | managers |
| `removeRecipients` | removing recipients | managers |
| `changeRoles` | `space.setRoles` | managers |
| `changeRules` | `space.updateRules` | managers |
| `rotateKey` | `space.rotateKey` (never `"nobody"`) | members |
| `editPublicMeta` | `space.updatePublicMeta` | managers |
| `editPrivateMeta` | `space.updatePrivateMeta` | managers |

An addition of both kinds takes both add rules, and adding a manager also takes
`changeRoles`. Pass rules to `createSpace` in `opts.rules`; `space.updateRules`
changes only the rules it names (at least one).

#### Remember what was verified

The library checks the signed history of every Group and Space, and remembers
how far it got. In a browser that memory ends with the page unless you give it
a place to live:

```ts
import { IndexedDbDeviceStore, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({ deviceStore: new IndexedDbDeviceStore() });   // every connection gets its pins
```

Without it every reload starts from first contact, and a Bridge that serves an
older history or swaps a key after a reload is not caught. Your own store works
too: any object with `load(key)` and `save(key, blob, expected)` (`PinStore`),
where `save` is a compare-and-swap, passed to `connection.setPinStore` right
after connecting.

### Breaking changes: roles and rules on the Bridge

Roles and rules of Groups and Spaces are now kept and enforced by the Bridge, not
signed. Groups and Spaces created with an earlier development build must be
recreated, and the library needs the matching PrivMX Bridge. What changed for
callers:

- `GroupLogEntry` has `added` in place of `addedUsers` and `addedManagers`, and
  `GroupLogKind` no longer has `"roles"` or `"policy"`: role and rule changes are
  not in the log.
- `SpaceLogEntry.refreshedGroups` entries no longer have `role`.
- A Space `manager` no longer implies permissions: the Space's rules
  (`SpaceRules`) say what each role may do.
- Reads return rules as `ServedRules<...>` (`Group.rules`, `GroupSummary.rules`,
  `SpaceState.rules`, `group.rules()`): a rule may be `""` when the Bridge serves
  none that parses.
- A rules object naming no rule (an update) or a key that is no rule throws
  `InvalidParams`: `updateGroupRules`, `updateSpaceRules`, the rules of
  `createGroup`, `GroupClient.create` and `createSpace`, and `updateRules` on a
  Group or Space.
- A Space recipient, reference or role change naming both a Group and a user,
  or neither, throws `TypeError`.
- `space.onChange` receives `SpaceChange`: a deletion carries only `spaceId`,
  `contextId` and `changeKind: "deleted"`. `SpaceChangeKind` no longer has
  `"deleted"`, and the `SPACE_DELETE` payload is `SpaceDeletedEventData`.
- The low-level Space event `spaceChanged` is replaced by one type per
  subscription: `spaceCreated` (`SPACE_CREATE`), `spaceUpdated` (`SPACE_UPDATE`)
  and `spaceDeleted` (`SPACE_DELETE`).
- `GroupErrorCode.CANNOT_EXTRACT_SPACE_CHANGED_EVENT` is removed (0xd0024 is not
  reused); the Space events have `CANNOT_EXTRACT_SPACE_{CREATED,UPDATED,DELETED}_EVENT`
  (0xd0026 to 0xd0028). 0xd0025 is `GROUP_CHANGE_NEEDS_ANOTHER_MANAGER`: a manager
  that wrote the Group's metadata cannot demote itself or narrow its own
  metadata rule; another manager has to.

## What's included

With a Group in hand, choose a container by the shape of your data. The Group
already answers who may read it.

| You need | Use | Create with |
| --- | --- | --- |
| A conversation or a feed | **Thread** | `createThread(…, groups)` |
| Files, chunked, any size | **Store** | `createStore(…, groups)` |
| Records under keys | **KVDB** | `createKvdb(…, groups)` |
| Submissions from outside the Context | **Inbox** | `createInbox(…, groups)` |
| Full-text search over encrypted documents | **Search Index** | `createSearchIndex(…, groups)` |
| Live audio and video | **Stream Room** | `createStreamRoom(…, groups)` |

### Giving a Group access

Every container takes the same optional last argument: a list of
`GroupGrantWithKey`, which pairs the Group id with the key you verified it at.

```ts
import { strToUint8 } from "@simplito/privmx-webendpoint";

const threads = await connection.getThreadApi();
const grant   = await groups.grantFor(groupId, "user");   // or "manager" of this container; refuses an unverified Group

const threadId = await threads.createThread(
    contextId, [alice], [alice], publicMeta, privateMeta, undefined, [grant],
);

await threads.sendMessage(threadId, new Uint8Array(), new Uint8Array(), strToUint8("Hello"));
```

The container keeps its own `users` and `managers` lists. Use those for one-off
guests and let the Group carry everyone else.

### Files in a Store

`uploadFile` is the whole upload. One call, streamed, with progress and
cancellation.

```ts
const store  = await connection.getStoreApi();
const fileId = await store.uploadFile({
    storeId, file,                                   // a File, a Blob, anything with size + stream()
    onProgress: (sent) => setPct(sent / file.size),
    signal,                                          // cancelling deletes the partial upload
});

await store.saveFileToDisk(fileId);                  // streams to disk where the browser allows it
```

To read, call `store.fileReadable(fileId, { from, length })` and you get an
ordinary `ReadableStream`. Hand it to `new Response(...)`, pipe it somewhere, or
take a self-closing handle with `store.openFileHandle(fileId)` when you want to
seek by hand. `InboxApi` has the same two read methods for attachments.

---

## Search over encrypted data

A server holding ciphertext cannot run your query. A **Search Index** solves that
by keeping the index where the plaintext already is. The Bridge stores the index
encrypted. Your app opens it in the browser and changes it as documents come and
go.

Opening an index downloads nothing. The engine reads the fragments a query
touches, at byte offsets, and writes back the parts it changed, so an index far
larger than memory still works.

<img src="docs/diagrams/search.svg" alt="Sequence: open the index, add documents, commit to upload the changed encrypted index to the Bridge, search locally, then close the handle." width="100%">

An Index is a container like the others. Same `users` and `managers`, same
`groups` grant, same `staleGroups`, and the same automatic re-key on the next
write after somebody leaves a Group.

### Indexing and searching

```ts
import { Types } from "@simplito/privmx-webendpoint";

const search = await connection.getSearchApi();

const indexId = await search.createSearchIndex(
  contextId, [me], [me], publicMeta, privateMeta,
  Types.IndexMode.WITH_CONTENT,                   // keep the text, so hits can show it
  undefined,                                      // policies
  [grant],                                        // the Group that may search it
);

const handle = await search.openSearchIndex(indexId);

await search.addDocument(handle, messageId, "the invoice was rewritten");
const hits = await search.searchDocuments(handle, "invoice", { skip: 0, limit: 20, sortOrder: "desc" });
//    hits.readItems[].name  ->  what you indexed it under, e.g. a message id

await search.closeSearchIndex(handle);
```

`IndexMode.WITH_CONTENT` keeps the text in the index, so results can carry it.
`WITHOUT_CONTENT` keeps only what a query needs to match, which suits you when
the content lives in a Thread or a Store and `name` points at it.

### Batch your writes

Each commit writes the changed fragments and syncs them, so a commit per document
costs a round of network writes per document:

```ts
await search.beginTransaction(handle);
for (const m of batch) await search.addDocument(handle, m.id, m.text);
await search.commit(handle);                       // one upload for the batch
```

`rollback(handle)` throws the batch away. In a chat, open a transaction on the
first message and commit a second or two after the last one. Other members find a
document once the commit lands.

### Two rules before you build on it

- **One open handle per index.** Two open handles on the same index leave it
  empty for whoever holds the older one. Close the previous
  handle before opening another, the way `example/group-chat` does when a member
  re-enters the room.
- **The index is its own thing.** Deleting a message from a Thread leaves it
  findable until you call `deleteDocument` too.

[`example/group-chat`](example/group-chat) is a chat with one Group given to both
a Thread and an Index, including the batching above.

### Keep downloaded chunks across reloads

An index lives in Store files, and the library caches their encrypted chunks in
memory (32 MiB by default, `setup({ memoryCacheBytes })`). A page reload empties
that cache, so the first search downloads the index again. Keep the chunks in
the device store to read them from the device instead:

```ts
import { IndexedDbDeviceStore, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({
    deviceStore: new IndexedDbDeviceStore(),
    cache: { chunks: "device", chunksDeviceBytes: 256 * 1024 * 1024 },
});
```

It covers every Store file too. The cache holds ciphertext only, and the library
checks each chunk against the file's hash, so a changed entry is downloaded again.
It does reveal which files the user read, also after logout: on a shared device,
call `Endpoint.clearCache()` when the user logs out (it keeps the pins). Set it in
`setup()`, before the first connection; the library fixes the cache at the first
connection. `cache.chunks: "off"` turns caching off.

---

## Live audio and video

A **Stream Room** carries WebRTC audio and video between its members. Every
media frame is encrypted with AES-256-GCM in a Web Worker before it reaches the
network, so the media server routes frames it cannot play.

Create one the way you create any container, with the same `groups` grant:

```ts
const streams = await connection.getStreamApi();

const roomId = await streams.createStreamRoom(
    contextId, [me], [me], publicMeta, privateMeta,
    undefined,                                       // policies
    undefined,                                       // emptyRoomTtl
    [grant],
);
```

**To publish.** Join, make a stream, stage the tracks you want, then publish:

```ts
await streams.joinStreamRoom(roomId);

const handle = await streams.createStream(roomId);
const media  = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
for (const track of media.getTracks()) {
    await streams.addStreamTrack(handle, { track });
}

await streams.publishStream(handle, (state) => console.log("peer connection", state));
```

Stage more track changes later and apply them with `updateStream(handle)`. Stop
with `unpublishStream(handle)`, and leave with `leaveStreamRoom(roomId)`.

**To receive.** Register a listener, ask the room what is on offer, then
subscribe to the streams you want:

```ts
streams.addRemoteStreamListener({
    streamRoomId: roomId,
    onRemoteStreamTrack: (event) => attachToVideoElement(event.track),   // RTCTrackEvent
    onRemoteData: (bytes, error) => {
        if (!error) handleDataChannelBytes(bytes);
    },
});

const available  = await streams.listStreams(roomId);                    // StreamInfo[]
const subscriber = await streams.createSubscriberStream(
    roomId,
    available.map((s) => ({ streamId: s.id })),                          // whole streams
);
```

To take single tracks instead of whole streams, add `streamTrackId` to a
subscription. Adjust the set later with `updateSubscriberStream`, and tear it
down with `removeSubscriberStream(subscriber)`.

**Two more things you may want.** `addStreamTrack(handle, { createDataChannel: true })`
gives you a track id for `sendData(trackId, bytes)`, which sends encrypted bytes
over a data channel. And `readAudioStats()` returns the current audio levels for
local and remote tracks in one call, with no timer of its own, so poll it on
whatever interval your UI needs.

---

## Small helpers

Four things come up in every project, so the SDK ships them. Import from the
package root.

**Turn a Group into a grant.** Every `create*` and `update*` call wants the same
four fields copied off a Group:

```ts
import { groupGrant } from "@simplito/privmx-webendpoint";

const readGrant = await groups.grantFor(groupId);        // reads the Group for you
const heldGrant = groupGrant(group, "manager");          // when you already hold it
```

`grantFor` defaults to the `"user"` role and takes `"manager"` as a second
argument.

**Turn ids into users with keys.** `Thread.users` and its siblings hold ids,
while `update*` and `rotate*Keys` want public keys:

```ts
const users = await connection.resolveUsers(contextId, thread.users);
```

It pages through the Context for you and keeps your order. An id the Context
does not know throws, because a quietly shorter roster would drop somebody.

**Move between bytes and text or JSON.** Payloads and metadata are
`Uint8Array`:

```ts
import { strToUint8, uint8ToStr, serializeObject, deserializeObject } from "@simplito/privmx-webendpoint";

await threads.sendMessage(threadId, new Uint8Array(), serializeObject({ kind: "note" }), strToUint8("hi"));

const message = await threads.getMessage(messageId);
uint8ToStr(message.data);                                // "hi"
deserializeObject(message.privateMeta);                  // { kind: "note" }
```

**Put a stream pipeline together.** `progressStream(onBytes)` counts bytes as
they pass, and `takeStream(n)` cuts a stream off after `n` bytes. Both fit
anywhere in a `pipeThrough` chain. See [Files of any size](#4-files-of-any-size).

---

## Examples

Three runnable apps live in [`example/`](example). Each one starts a local
Bridge with `scripts/example_bridge`, installs the SDK from a local build, and
runs on `npm run dev`.

| Example | What it is |
| --- | --- |
| [`example/vite`](example/vite) | The smallest complete app. Connect, make a Thread, send a message. |
| [`example/group-chat`](example/group-chat) | A chat for two, with one Group given to a Thread and a Search Index, and membership changes you can watch. |
| [`example/secure-intake`](example/secure-intake) | Anonymous submissions to a team, on GroupClient: subject, published key, anonymous writer. Sealed files, ranged reads, and a store that reads nothing. |

---

## Loading the WASM assets

The assets are exported at `@simplito/privmx-webendpoint/assets/*`. Pick the
strategy that fits your setup:

**A. Zero-config (recommended, any bundler)** - Vite / webpack 5 / Rollup / Parcel / Next:

```ts
import { setupAuto } from "@simplito/privmx-webendpoint";
await setupAuto();                       // resolves assets via import.meta.url
```

`setupAuto()` is ESM-only (it relies on `import.meta.url`).

> **Vite users:** exclude the SDK from pre-bundling so `import.meta.url` resolves
> the assets against the real package location:
> ```ts
> optimizeDeps: { exclude: ["@simplito/privmx-webendpoint"] }
> ```
> See [`example/vite/vite.config.ts`](example/vite/vite.config.ts) for the full setup.

**B. Per-asset URLs** - when you want explicit control (any unset URL falls back to
`assetsBasePath`):

```ts
import { Endpoint } from "@simplito/privmx-webendpoint";
await Endpoint.setup({
  wasmModuleUrl: new URL("@simplito/privmx-webendpoint/assets/endpoint-wasm-module.js",   import.meta.url).href,
  wasmUrl:       new URL("@simplito/privmx-webendpoint/assets/endpoint-wasm-module.wasm", import.meta.url).href,
  workerUrl:     new URL("@simplito/privmx-webendpoint/assets/privmx-worker.js",          import.meta.url).href,
});
```

`wasmUrl` is wired into the Emscripten `locateFile`, so the `.wasm` can live anywhere.

**C. Copy to a served directory** - no bundler, or you prefer static hosting:

```bash
cp node_modules/@simplito/privmx-webendpoint/assets/* ./public/privmx-assets/
```
```ts
import { Endpoint } from "@simplito/privmx-webendpoint";

await Endpoint.setup({ assetsBasePath: "/privmx-assets" });
```

| Asset | Purpose |
| --- | --- |
| `endpoint-wasm-module.js` | Emscripten glue (injected by `setup()`) |
| `endpoint-wasm-module.wasm` | The C++ core (~6.7 MB; serve gzip/brotli) |
| `privmx-worker.js` | E2EE web worker (streaming) |
| `rms-processor.js` | Audio worklet behind `readAudioStats()` |

Framework copy snippets (for strategy C): **Vite** -
[`vite-plugin-static-copy`](https://www.npmjs.com/package/vite-plugin-static-copy);
**Next.js** - copy into `public/` in a `postinstall`, call `setup()` client-side only;
**webpack** - `CopyWebpackPlugin`.

---

## Common tasks

Files and Groups have their own sections above:
[Files of any size](#4-files-of-any-size) and
[Files in a Store](#files-in-a-store). What is left:

**Take submissions from outside (Inbox).** Works on a guest connection from
`connectPublic`: `createFileHandle` per attachment, then `prepareEntry`,
`writeToFile`, `sendEntry`. To take a submission the Bridge never records at
all, see [senders with no account](#5-senders-with-no-account).

**Older file helpers.** `FileUploader`, `StreamReader` and `downloadFile` in
`@simplito/privmx-webendpoint/extra` still work the way they always did. In new
code use the methods on `StoreApi`, `InboxApi` and `GroupApi`. Those stream,
take an `AbortSignal`, and close their own handles.

See the [API reference](https://docs.privmx.dev/docs/latest/reference/webendpoint/core/connection)
for the full surface; every method carries inline docs (hover in your IDE).

---

## Receiving events

Build a subscription query, subscribe, then drive the global queue:

```ts
import { Endpoint, Types } from "@simplito/privmx-webendpoint";

const query = await threadApi.buildSubscriptionQuery(
  Types.ThreadEventType.MESSAGE_CREATE,
  Types.ThreadEventSelectorType.THREAD_ID,
  threadId,
);
await threadApi.subscribeFor([query]);

const queue = await Endpoint.getEventQueue();
for await (const event of queue) {         // ends when queue.emitBreakEvent() fires
  console.log(event.channel, event.type, event.data);
}
```

(`queue.waitEvent()` is still there if you would rather drive the loop yourself.)

For a higher-level option, every connection exposes a **single event manager**
(`connection.getEventManager()`) that runs the loop and dispatches to **typed**
callbacks for you. Subscribe to events from any container: Threads, Stores, Inboxes,
KVDBs, Streams, Groups, custom events, user/Context membership and connection-state - through the
one `subscribe()` call, mixing containers freely. Use only one of the two: a
`GroupClient` (`onChange`, `onSignal`) runs the event manager, and a second reader
of the raw queue loses events to it.

```ts
import {
  Types,
  createThreadSubscription,
  createStoreSubscription,
} from "@simplito/privmx-webendpoint";

const events = await connection.getEventManager();

const ids = await events.subscribe([
  createThreadSubscription({
    type: Types.ThreadEventType.MESSAGE_CREATE,
    selector: Types.ThreadEventSelectorType.THREAD_ID,
    id: threadId,
    callbacks: [(e) => console.log(e.data)], // e.data is typed as Types.Message
  }),
  createStoreSubscription({
    type: Types.StoreEventType.FILE_CREATE,
    selector: Types.StoreEventSelectorType.STORE_ID,
    id: storeId,
    callbacks: [(e) => console.log(e.data)], // e.data is typed as Types.File
  }),
]);

// later
await events.unsubscribe(ids);
```

Build each entry with the typed `create*Subscription` helper for the container you
want (`createThreadSubscription`, `createStoreSubscription`,
`createInboxSubscription`, `createKvdbSubscription`, `createStreamSubscription`, `createGroupSubscription`,
`createGroupCustomEventSubscription`, `createEventSubscription`,
`createUserEventSubscription`, `createConnectionSubscription`). `PrivmxClient`
exposes the same single `getEventManager()` - see the [example](example/vite) and
the API reference.

---

## Error handling

API methods reject with **`NativeError`** for server/crypto failures. Branch on the
exported error-code constants instead of matching message strings:

```ts
import { NativeError, StoreErrorCode } from "@simplito/privmx-webendpoint";

try {
  await storeApi.closeFile(handle);
} catch (e) {
  if (e instanceof NativeError && e.code === StoreErrorCode.FILE_VERSION_MISMATCH) {
    // someone updated the file concurrently - re-open and retry
  }
}
```

`NativeError` carries `code` (number), `scope` (`"Core"`, `"Store"`, …) and
`fullMessage`. Code constants are exported per scope: `CoreErrorCode`,
`ConnectionErrorCode`, `ThreadErrorCode`, `StoreErrorCode`, `InboxErrorCode`,
`KvdbErrorCode`, `LockErrorCode`, `SearchErrorCode`, `GroupErrorCode`, 
`EventErrorCode`, `StreamRoomErrorCode`.

The checks `GroupClient` makes itself (who created a Group, its exact members,
whether its history verified) reject with `GroupClientError`, which is a
`NativeError` too, with a `GroupErrorCode`. So one branch covers both:

```ts
import { NativeError, GroupErrorCode, id } from "@simplito/privmx-webendpoint";

try {
  await client.open(["chat-app", "chat", id(chatRow.chatId)], { createdBy: chatRow.createdBy });
} catch (e) {
  if (!(e instanceof NativeError)) throw e;
  switch (e.code) {
    case GroupErrorCode.GROUP_DOES_NOT_EXIST:   // nobody created it yet
      break;
    case GroupErrorCode.GROUP_WRONG_CREATOR:    // someone else took the subject: an attack, never retry
    case GroupErrorCode.GROUP_HISTORY_FORK:     // PrivMX Bridge served another history: an attack
      break;
    default:
      throw e;
  }
}
```

---

## Logging

The library is **silent by default**. Opt into diagnostics (or pipe logs to your own
sink) with `setEndpointLogger`:

```ts
import { setEndpointLogger } from "@simplito/privmx-webendpoint";

setEndpointLogger({ level: "warn" });                 // "silent" | "error" | "warn" | "info" | "debug"
setEndpointLogger({ sink: (lvl, label, args) => myLogger.log(label, ...args) });
```

---

## Lifecycle

```
setup()  -->  connect() / connectPublic()  -->  connection.getXApi()  -->  …work…  -->  connection.disconnect()
 (once)        (per session)                   (cached per connection)            (frees all APIs + WASM objects)
```

`disconnect()` invalidates every API created from that connection (including stream
sessions and the E2EE worker) - no manual per-API cleanup is needed. Calling a method
on an API after disconnect throws.

---

## Production checklist

- **Cross-origin isolation:** serve `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (see the Vite guide above).
- **Worker threads:** `setup({ workerCount })` sets the async-engine pool (default 4,
  min 2); raise it for heavy parallel file transfers.
- **Memory:** the WASM heap is fixed at 260 MB - stream large files in chunks rather
  than buffering whole files in memory on top of it.
- **Chunk cache:** the in-memory chunk cache defaults to 32 MiB of that heap
  (`setup({ memoryCacheBytes })`); add `cache: { chunks: "device" }` beside a
  `deviceStore` to keep downloaded chunks across reloads (see
  [Keep downloaded chunks across reloads](#keep-downloaded-chunks-across-reloads)).
- **Compression:** the `.wasm` is ~6.7 MB; serve it gzip/brotli (brotli ≈ −70%).
- **Errors:** treat `NativeError` as your typed failure channel (see above).
- **Groups:** pass `deviceStore: new IndexedDbDeviceStore()` to `setup`, so what was
  verified survives a reload, and right after connecting call `connection.setUserVerifier(...)` (or
  `useKeyContinuity()`), so user IDs in Group checks are bound to the right keys.
  See [Before you start](#before-you-start).

---

## Packaging

The package is **ESM-only** (`"type": "module"`) - tree-shakeable, with `.js`
extensions on all internal imports so it resolves under native Node and every
bundler, and `import.meta.url`-based asset loading via `setupAuto()`. Use it
from a bundler (Vite, webpack 5, Rollup, Next, …) or native ESM; there is no
CommonJS `require` build. For `<script>`-tag / non-bundler usage, a standalone
browser bundle is available at `dist/bundle/privmx-endpoint-web.js`.

> **Subresource Integrity (CDN users):** the `.wasm` is pinned by `build-manifest.sh`.
> If you serve it from a CDN, generate an SRI hash
> (`openssl dgst -sha384 -binary endpoint-wasm-module.wasm | openssl base64 -A`) and
> use a long-lived immutable cache header.

---

## Building from source

Only needed if you change the C++ core; most contributors only touch TypeScript.

**Prerequisites:** Node.js 20+, Emscripten (the pipeline sources `emsdk` 4.0.19 from
the repo root), CMake, and Clang-format v18 for the C++ lint.

| Command | Description |
| --- | --- |
| `npm run build` | Full release build: clean -> WASM -> compile TS (ESM) -> bundle (Vite) |
| `npm run build:debug` | Full debug build (see below) |
| `npm run build:wasm` | Compile C++ -> WebAssembly (release flags) |
| `npm run build:js` | Compile TypeScript + bundle assets (no WASM recompile) |
| `npm run compile` | Emit the ESM `dist/` output (tsc + `.js`-extension fixup) |
| `npm run watch:types` | Watch TypeScript |

**Release vs debug** - release is `-O3 -flto`, `ASSERTIONS=0`, `SAFE_HEAP=0`. A debug
build (`npm run build:debug` or `PRIVMX_BUILD_TYPE=debug npm run build:wasm`) swaps in
`-O0 -g -gsource-map` (C++ source-mapped in DevTools), `ASSERTIONS=2`, `SAFE_HEAP=1`,
`STACK_OVERFLOW_CHECK=2`, and `-DDEBUG`. Debug builds are larger and slower - local use only.

---

## Testing

**Unit (Vitest):**

```bash
npm test                # vitest run
```

**End-to-end (Playwright + Docker).** `tests/compose.yaml` brings up Janus,
Coturn and MongoDB. The test fixture starts a Bridge container per worker.

```bash
cd tests && docker compose up -d && cd ..   # media servers and the database
npm run test:e2e                            # Chromium
npm run test:e2e:manybrowsers               # all browsers
```

**Lint & format** (oxlint + oxfmt; clang-format for C++):

```bash
npm run lint            # TypeScript
npm run docs:check      # every public symbol documented, every link resolves
npm run lint:clang-format
npm run format          # auto-format TS
```

---

## License

Licensed under the **PrivMX Free License**. Copyright © Simplito. All rights reserved.
