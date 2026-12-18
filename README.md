<p align="center">
  <br>
  <br>
  <a href="https://privmx.dev" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
      <source media="(prefers-color-scheme: light)" srcset="docs/logo-light.svg">
      <img alt="PrivMX logo" src="docs/logo-light.svg" height="80">
    </picture>
  </a>
  <br>
  <br>
</p>
<br/>
<p align="center">
  <a href="https://www.npmjs.com/package/@simplito/privmx-webendpoint"><img src="https://img.shields.io/npm/v/@simplito/privmx-webendpoint.svg" alt="npm package"></a>
  <a href="https://github.com/simplito/privmx-webendpoint/actions/workflows/tests.yml"><img src="https://github.com/simplito/privmx-webendpoint/actions/workflows/tests.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://docs.privmx.dev/docs/latest/start/how-it-works"><img src="https://img.shields.io/badge/encryption-end--to--end-00E069.svg" alt="end-to-end encryption"></a>
  <a href="https://docs.privmx.dev"><img src="https://img.shields.io/badge/docs-privmx.dev-00E069.svg" alt="documentation"></a>
  <a href="#packaging"><img src="https://img.shields.io/badge/types-included-3178c6.svg" alt="types included"></a>
  <a href="#packaging"><img src="https://img.shields.io/badge/module-ESM-f7df1e.svg" alt="ESM module"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-PrivMX%20Free-blue.svg" alt="license"></a>
</p>
<p align="center">
  <a href="https://docs.privmx.dev/docs/latest/start/installation?lang=js"><b>Getting Started</b></a> ·
  <a href="https://docs.privmx.dev/docs/latest/reference/webendpoint/core/endpoint"><b>API Reference</b></a> ·
  <a href="https://docs.privmx.dev/docs/latest/start/how-it-works"><b>How PrivMX Works</b></a>
</p>
<br/>

# PrivMX Web Endpoint

PrivMX Web Endpoint is a TypeScript SDK for end-to-end encrypted messaging, file
storage, full-text search and audio/video in web apps. Your server and
**PrivMX Bridge** store only ciphertext: a C++ cryptography core, compiled to
WebAssembly, encrypts and decrypts everything on the device.

You work with two concepts. A **Group** is who you share with: a list of people
with a key of its own. A **container** is what you share: Threads, Stores,
Inboxes, KVDBs, Search Indexes, and Stream Rooms. You encrypt data for a Group
directly, or give a Group access to a container that fits your data.

The snippet below connects to the Bridge, creates a Group for one note of your
app, and encrypts a value for it:

```ts
import { Endpoint, IndexedDbDeviceStore, id, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({ deviceStore: new IndexedDbDeviceStore() });
const connection = await Endpoint.connect(privateKey, solutionId, bridgeUrl);
await connection.useKeyContinuity();

const client = await connection.createGroupClient(contextId);
const note   = await client.create(["my-app", "note", id(noteId)], [
    { user: alice, role: "manager" },
    { user: bob, role: "user" },
]);

const sealed = await note.encrypt(["body"], new TextEncoder().encode("ship it"));
const opened = await note.decrypt(["body"], sealed, { expectedAuthor: alice.userId });
```

`useKeyContinuity` makes the connection remember the first key it sees for each
user and refuse a swapped one. The Group takes its name from the note it serves.
Store `note.createdBy` with your record, because every device opens the Group
with it. The envelope is bound to where the value lives in your data, and
`decrypt` checks that the author you expect wrote it.

To run it, you need a browser page with cross-origin isolation (see
[Quick start](#quick-start)) and a running
[PrivMX Bridge](https://docs.privmx.dev/docs/latest/start/quick-start); the SDK
runs in browsers only.

---

## Contents

- [How it works](#how-it-works)
- [Quick start](#quick-start)
  - [1. Run a PrivMX Bridge](#1-run-a-privmx-bridge)
  - [2. Install the package](#2-install-the-package)
  - [3. Serve the page cross-origin isolated](#3-serve-the-page-cross-origin-isolated)
  - [4. Create a key and register the user](#4-create-a-key-and-register-the-user)
  - [5. Connect, and choose who vouches for keys](#5-connect-and-choose-who-vouches-for-keys)
- [Working with Groups](#working-with-groups)
  - [1. Make a Group](#1-make-a-group)
  - [2. Add and remove people](#2-add-and-remove-people)
  - [3. Encrypt something for a Group](#3-encrypt-something-for-a-group)
  - [4. Files of any size](#4-files-of-any-size)
    - [Many small items in order](#many-small-items-in-order)
  - [5. Senders with no account](#5-senders-with-no-account)
  - [6. Live notifications](#6-live-notifications)
  - [7. Groups by the entity they serve](#7-groups-by-the-entity-they-serve)
    - [One key for several Groups](#one-key-for-several-groups)
- [What's included](#whats-included)
  - [Giving a Group access](#giving-a-group-access)
  - [Files in a Store](#files-in-a-store)
  - [Submissions from outside (Inbox)](#submissions-from-outside-inbox)
  - [Listing, paging and filtering](#listing-paging-and-filtering)
- [Search over encrypted data](#search-over-encrypted-data)
- [Live audio and video](#live-audio-and-video)
- [Small helpers](#small-helpers)
- [Examples](#examples)
- [Loading the WASM assets](#loading-the-wasm-assets)
- [Receiving events](#receiving-events)
- [Error handling](#error-handling)
- [Logging](#logging)
- [Lifecycle](#lifecycle)
- [Packaging](#packaging)
- [Building from source](#building-from-source)
- [Testing](#testing)
- [License](#license)

---

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/pipeline-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/pipeline-light.svg">
  <img src="docs/diagrams/pipeline-light.svg" alt="In the browser, your app hands plaintext to PrivMX Web Endpoint, a TypeScript API over a WebAssembly core. Only ciphertext goes out, to PrivMX Bridge and to your own storage." width="100%">
</picture>

Your app encrypts data before it touches the network. Your private key signs you
in and opens your data on the device, and it stays there.

Start with **`Endpoint`** (`setup` or `setupAuto`, then `connect` or
`connectPublic`). Take the APIs you need off the connection:
`getGroupApi()`, `getThreadApi()`, `getStoreApi()`, `getInboxApi()`,
`getKvdbApi()`, `getSearchApi()`, `getStreamApi()`, `getEventManager()`.

Two words you will meet right away:

- **Solution / Context.** Scopes in PrivMX Bridge; `setup.sh` creates one of each. A Context
  is the workspace holding your users, Groups and containers.
- **`publicMeta` and `privateMeta`.** Most objects carry two metadata blobs. The
  server can read `publicMeta`, so keep secrets out of it. Your app encrypts
  `privateMeta`, and payloads are always encrypted. Both are raw `Uint8Array`,
  and the usual thing to put in them is a JSON string, so the SDK ships
  `serializeObject` / `deserializeObject` for exactly that (see
  [Small helpers](#small-helpers)).

---

## Quick start

### 1. Run a PrivMX Bridge

PrivMX Bridge is the server your app talks to. The Dockerised CLI pulls the
images and generates the keys and a Context for you:

```bash
git clone https://github.com/simplito/privmx-bridge-docker
cd privmx-bridge-docker
./setup.sh
```

It prints a Bridge URL, a Solution ID, a Context ID, and a **management API key**
(`apiKeyId` and `apiKeySecret`) that stays on **your** server.
[Deploy to a VPS](https://docs.privmx.dev/docs/latest/start/deploy-to-vps) covers a server install.

### 2. Install the package

```bash
npm install @simplito/privmx-webendpoint
```

### 3. Serve the page cross-origin isolated

The core uses `SharedArrayBuffer`, which browsers allow only on an isolated
page. Serve these two headers, in development and in production:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

In Vite that takes a five-line dev-server plugin: see
[`example/vite/vite.config.ts`](example/vite/vite.config.ts).

### 4. Create a key and register the user

Your app makes the private key in the browser and keeps it there. Send the
**public** key to your backend, which adds the user to the Context with the
management API key:

```ts
import { Endpoint } from "@simplito/privmx-webendpoint";

const crypto     = await Endpoint.createCryptoApi();
const privateKey = await crypto.generatePrivateKey();
const pubKey     = await crypto.derivePublicKey(privateKey);

await fetch("/api/register-user", {
    method: "POST",
    body: JSON.stringify({ userId, pubKey }),
});
```

That API key can administer your whole Solution, so keep it off the browser.
[`example/vite/src/server.ts`](example/vite/src/server.ts) shows the two Bridge
calls your backend makes: `manager/auth` and `context/addUserToContext`.

### 5. Connect, and choose who vouches for keys

```ts
import { Endpoint, IndexedDbDeviceStore, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({ deviceStore: new IndexedDbDeviceStore() });
const connection = await Endpoint.connect(privateKey, solutionId, bridgeUrl);

await connection.setUserVerifier({
    verify: async (requests) => askYourServer(requests),
});
```

`setupAuto` loads the WASM core from the installed package; if your bundler
cannot resolve package assets, see [Loading the WASM assets](#loading-the-wasm-assets).
The device store keeps, in IndexedDB, what the library has already verified, so
a reload does not start trust from scratch.

Right after connecting, before any Group API, decide who vouches for your users'
keys: your server (`setUserVerifier`, which gets a batch of requests and returns
one boolean per request) or the user on first contact
(`connection.useKeyContinuity()`). Every Group check that names a user trusts
this answer; without one, PrivMX Bridge decides which key belongs to which user.
See [Key continuity](https://docs.privmx.dev/docs/latest/start/tutorial-key-continuity) and
[User verifier](https://docs.privmx.dev/docs/latest/start/tutorial-user-verifier).

The rest of this README assumes `connection` is that Connection and `me` is
`{ userId, pubKey }`.

---

## Working with Groups

A **Group** is a list of people in a Context, with a key of its own. It does two
jobs. You give it access to containers, and you encrypt data for it directly.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/groups-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/groups-light.svg">
  <img src="docs/diagrams/groups-light.svg" alt="Members belong to one Group. The Group is granted to a Thread, a Store, a Search Index and a Stream Room, so you edit membership in one place." width="100%">
</picture>

Every container in the next section takes a Group, so start here.

Sections 1 to 6 use `GroupApi`, the low layer, which names a Group by its ID.
In an app, name Groups by the thing they serve instead, with `GroupClient`:
start with [7. Groups by the entity they serve](#7-groups-by-the-entity-they-serve).

### 1. Make a Group

```ts
const groups = await connection.getGroupApi();

const groupId = await groups.createGroup(
    contextId,
    [bob],
    [alice],
    new TextEncoder().encode(JSON.stringify({ name: "Design" })),
    new Uint8Array(),
);

const group = await groups.getGroup(groupId);
if (group.error) throw new Error("the Group did not verify");
console.log(group.keyVersion, group.users, group.managers);
```

`createGroup` takes the users, the managers, then `publicMeta`, which PrivMX
Bridge reads, and `privateMeta`, which it does not. `users` and `managers` are two
separate lists: put each member in one of them. The roster is both lists together.
`getGroup` verifies the Group's signed history. If that fails, `getGroup` sets
`error`, and the roster is only PrivMX Bridge's word.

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
await groups.removeGroupMembers(groupId, ["bob", "carol"]);
```

The key version moves once per call, not once per person, so remove everybody in
one call. After a removal:

- The Group's public key changes, as it does after `rotateGroupKey` and
  `replaceGroupMemberKeys`. Read `groupPubKey` again with `getGroup` (or let
  `grantFor` do it) before you hand out a new grant or link.
- Containers list the Group in `staleGroups` until your next write to them,
  which re-keys them for you.
- A member who is still connected keeps reading with the key their session
  already holds. A fresh session does not.

Removal cost grows with the *logarithm* of the Group size, so Groups of a few
thousand people are fine.

**Roles and rules.** A role is not a key, so changing one moves nothing anybody
reads with:

```ts
await groups.setGroupRoles(groupId, [{ userId: "dana", role: "manager" }]);
await groups.updateGroupRules(groupId, { addMembers: "members" });
```

The second call lets any member add members. Eight rules decide who may add and
remove members, change roles, rules and visibility, replace member keys, and
edit the metadata. Each is `"managers"` (the default), `"members"` or
`"nobody"`, and the Bridge keeps and enforces them. Every membership and key
change, on the other hand, is a signed statement, and `getGroupLog` returns them
verified from the Group's creation. The full rules table, key versions, and what
happens when a member's own key changes are in
[Members, Roles and Rules](https://docs.privmx.dev/docs/latest/start/members-roles-and-rules).

### 3. Encrypt something for a Group

You do not need a container. `encrypt` seals the bytes for the Group, signs them
with your key, and binds them to **where the value lives in your data**. A name
you write in code is a string; anything that comes from data goes through `id()`:

```ts
import { id } from "@simplito/privmx-webendpoint";

const place  = ["my-app", "note", id(noteId), "body"] as const;
const sealed = await groups.encrypt(groupId, place, new TextEncoder().encode("ship it"));
await myBucket.put(key, sealed);
```

`decrypt` takes the same place, and the author you are about to show, usually
the one your server names next to the envelope:

```ts
const opened = await groups.decrypt(groupId, place, await myBucket.get(key), {
    expectedAuthor: row.authorId,
});
console.log("written by", opened.author.userId, "as", opened.author.role);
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

An envelope whose author was removed from the Group since still opens. Its
`author.role` is then `null`, so you show it as a former member's.

An envelope carries its own Group id and key version, so any member can open it
later, even after the key rotates, with nothing else alongside it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/group-keys-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/group-keys-light.svg">
  <img src="docs/diagrams/group-keys-light.svg" alt="The Bridge hands out group keys and tracks who is in the group. Your app seals data with that key and keeps the sealed bytes wherever it likes: your database, an S3 bucket, or a file you hand out." width="100%">
</picture>

The Bridge works as a key server here. It tracks who belongs to the Group and
hands out the group key, and every copy it holds is wrapped to a member's public
key, so the Bridge cannot open one either. Your app unwraps its own copy on the
device.

After that you decide where the sealed bytes live: a Postgres column, an S3
bucket, a file the user downloads. Wherever they go, only Group members can open them.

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

const info = await reader.info;
console.log(info.author?.userId, info.size);
```

`reader.info` rejects if the file was cut short.

For a **range**, ask which ciphertext bytes hold it and fetch only those:

```ts
const r = await groups.openFile(groupId, ["my-app", "scan", id(scanId)], envelope, {
    expectedAuthor: uploadedBy,
    from: 1 << 20,
    length: 64,
});
const { offset, length } = r.cipherRange;
const head = await new Response(
    myBucket.readableRange(key, offset, length!).pipeThrough(r.stream),
).text();
```

`cipherRange` is what you ask your storage for, for example in an HTTP Range
request, and the output starts at plaintext byte 1 MiB. A ranged read gives up
the completeness check, so `complete` comes back `false` there. The bytes you did read are still the author's.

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
too slow. A **sequence** (`beginSequence`, `appendToSequence`, `openSequence`)
signs once in its header, seals each item under the sequence's own key, and has
the author sign a checkpoint every 64 items. A reader opens each item at once
and learns that the author wrote it at the next checkpoint. `GroupClient`'s
`encryptSequence` and `decryptSequence` keep track of that for you. See
[Sequences](https://docs.privmx.dev/docs/latest/start/group-files#sequences).

### 5. Senders with no account

Someone outside your Context can encrypt something only the Group can open. A
tipster, a customer with a link, a form on a public page. They need the Group's
**id and public key**, both public, and a `connectPublic` session, which needs
no user, no registered key and no login:

```ts
import { Endpoint, id } from "@simplito/privmx-webendpoint";

const guest       = await Endpoint.connectPublic(solutionId, bridgeUrl);
const guestGroups = await Endpoint.createGroupApi(guest);

const sealed = await guestGroups.encryptAnonymously(
    groupId, groupPubKey, ["my-app", "tip", id(tipId)],
    new TextEncoder().encode("I saw the invoices being rewritten"),
);

const sealer = guestGroups.sealFileAnonymously({
    groupId, groupPubKey, location: ["my-app", "tip", id(tipId), "file"],
});
await file.stream().pipeThrough(sealer).pipeTo(myBucket.writable(key));
```

Sealing this way calls no server, so the Bridge never learns the submission
happened. Each call uses a throwaway keypair, so nobody can attribute it:
members open it with `decryptAnonymous`, which reports no sender, and `decrypt`
refuses it, so it never shows as a member's. The sender cannot read it back;
only Group members can.

A guest cannot send Group notifications, which need membership. Whatever
transport carried the ciphertext carries the "something arrived" signal too.

Every removal, key rotation, or member key replacement mints a new Group key, so
the key in a link goes out of date. A sender holding the old key still gets
through, so a published link does not break. Hand out a fresh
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
            if (e.data.error) return;
            showTyping(e.data.authorPubKey, deserializeObject(e.data.payload));
        }],
    }),
]);
```

An event whose `error` is set could not be opened: skip it. Payloads cap out
around 11 KB, and anyone offline misses the event. Put anything that has to
survive in a container.

### 7. Groups by the entity they serve

Everything above names a Group by its ID. That ID usually comes from your
server, in a row beside the record it protects, and whoever controls that row
decides which Group your user encrypts for. `GroupClient` removes the row. A
Group is named by its **subject**, the path of the entity it belongs to, and
its ID follows from that path.

```ts
const client = await connection.createGroupClient(contextId);

const chatId = crypto.randomUUID();
const chat = await client.create(
    ["chat-app", "chat", id(chatId)],
    [{ user: me, role: "manager" }, { user: dana, role: "user" }],
);
await myDb.chats.insert({ chatId, createdBy: chat.createdBy });

const body = await chat.encrypt(["message", id(messageId), "body"], strToUint8("Hello"));
```

Store `chat.createdBy` with your row. Every value is bound to the subject and its
place. Reading it, on another device:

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

Outsiders can write to a Group too. `alsoFor` adds other Groups as readers of
one value, `openAsOutsider` gives a non-member a writer that reads nothing back,
and `encryptFile` and `onSignal` cover files and live signals. A Group that
outsiders name has to be created with `{ visibleTo: "context" }`, so they can
read its public key. See [Create and Open Groups](https://docs.privmx.dev/docs/latest/start/create-and-open-groups) and
[Group Writers](https://docs.privmx.dev/docs/latest/start/group-writers).

#### One key for several Groups

`alsoFor` wraps a value's key once per reader, for every value. If the same
Groups read the same records all the time, a **Space** wraps one key for them
once, and writing a value wraps nothing. Create each team with
`{ visibleTo: "context" }`: whoever names a team by its subject without being
in it (here, sales naming support) has to see its public key. `supportLeadId` is
the creator of support's Group, made the same way on its lead's device:

```ts
const sales = await client.create(["crm", "team", id(salesId)], [{ user: me, role: "manager" }], {
    visibleTo: "context",
});
const space = await client.createSpace(["crm", "project", id(projectId)], [
    { subject: ["crm", "team", id(salesId)], createdBy: sales.createdBy, role: "manager" },
    { subject: ["crm", "team", id(supportId)], createdBy: supportLeadId, role: "user" },
]);
const sealedNote = await space.encrypt(["note", id(noteId)], strToUint8("Call the client"));

const opened = await space.decrypt(["note", id(noteId)], sealedNote, { expectedAuthor: row.authorId });
if (!opened.origin.authorAccess) {
    throw new Error("written by someone whose access is not confirmed");
}
```

Check `authorAccess`: it is `false`, or `null` when you cannot see the author's
Group. Someone removed from a team still holds the Space's key until it is
replaced, so the key alone does not say the author had access. Call
`space.rotateKey()` right after a removal to close that window at once. Rules,
events and the rest are in [Spaces](https://docs.privmx.dev/docs/latest/start/spaces).

---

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
const grant   = await groups.grantFor(groupId, "user");

const threadId = await threads.createThread(
    contextId, [alice], [alice], publicMeta, privateMeta, undefined, [grant],
);

await threads.sendMessage(threadId, new Uint8Array(), new Uint8Array(), strToUint8("Hello"));
```

`grantFor` reads and verifies the Group, and refuses one that does not verify.
Pass `"manager"` instead of `"user"` to make the Group a manager of the
container. The container keeps its own `users` and `managers` lists. Use those for one-off
guests and let the Group carry everyone else.

### Files in a Store

`uploadFile` is the whole upload. One call, streamed, with progress and
cancellation.

```ts
const store  = await connection.getStoreApi();
const fileId = await store.uploadFile({
    storeId, file,
    onProgress: (sent) => setPct(sent / file.size),
    signal,
});

await store.saveFileToDisk(fileId);
```

`file` is a `File`, a `Blob`, or anything with `size` and `stream()`. Aborting
`signal` deletes the partial upload. `saveFileToDisk` streams the file to disk
where the browser allows it.

To read, call `store.fileReadable(fileId, { from, length })` and you get an
ordinary `ReadableStream`. Hand it to `new Response(...)`, pipe it somewhere, or
take a self-closing handle with `store.openFileHandle(fileId)` when you want to
seek by hand. `InboxApi` has the same two read methods for attachments.

### Submissions from outside (Inbox)

An Inbox takes submissions on a guest connection from `connectPublic`:
`createFileHandle` per attachment, then `prepareEntry`, `writeToFile` and
`sendEntry`. To take a submission the Bridge never records at all, see
[Senders with no account](#5-senders-with-no-account).

### Listing, paging and filtering

Every `list*` call takes the same `PagingQuery`: `skip`, `limit` (100 max),
`sortOrder`, and optionally `sortBy`, `lastId` and `queryAsJson`. Prefer `lastId`
over `skip` on long lists, because it does not shift when somebody writes while
you page.

`queryAsJson` filters **on `publicMeta` only**, the one part of an object
the server can read, so it is the one part it can filter on. Decide what belongs
there when you design the object, not when you need the query:

```ts
const page = await threads.listMessages(threadId, {
    skip: 0, limit: 50, sortOrder: "desc",
    queryAsJson: JSON.stringify({
        kind: "invoice",
        "meta.amount": { $gt: 1000 },
        "#creator": "alice",
    }),
});
```

`$gt`/`$gte`/`$lt`/`$lte`/`$eq`/`$ne`, `$in`/`$nin`, `$startsWith`/`$endsWith`/
`$contains` and `$and`/`$or`/`$nor` are available. The full list, the built-in
`#` fields and the cursor rules are in
[Queries and pagination](https://docs.privmx.dev/docs/latest/start/pagination).

See the [API reference](https://docs.privmx.dev/docs/latest/reference/webendpoint/core/endpoint)
for the full surface; every method carries inline docs (hover in your IDE).

---

## Search over encrypted data

A server holding ciphertext cannot run your query. A **Search Index** solves that
by keeping the index where the plaintext already is. The Bridge stores the index
encrypted. Your app opens it in the browser and changes it as documents come and
go.

Opening an index downloads nothing. The engine reads the fragments a query
touches, at byte offsets, and writes back the parts it changed, so an index far
larger than memory still works.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/search-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/diagrams/search-light.svg">
  <img src="docs/diagrams/search-light.svg" alt="Sequence: open the index, begin a transaction, add documents, commit to write the changed fragments back to the Bridge, then search on the device. The client reads only the fragments a query needs." width="100%">
</picture>

An Index is a container like the others. Same `users` and `managers`, same
`groups` grant, same `staleGroups`, and the same automatic re-key on the next
write after somebody leaves a Group.

### Indexing and searching

```ts
import { Types } from "@simplito/privmx-webendpoint";

const search = await connection.getSearchApi();

const indexId = await search.createSearchIndex(
  contextId, [me], [me], publicMeta, privateMeta,
  Types.IndexMode.WITH_CONTENT,
  undefined,
  [grant],
);

const handle = await search.openSearchIndex(indexId);

await search.addDocument(handle, messageId, "the invoice was rewritten");
const hits = await search.searchDocuments(handle, "invoice", { skip: 0, limit: 20, sortOrder: "desc" });

await search.closeSearchIndex(handle);
```

The `undefined` argument is the policies, and `[grant]` lets the Group search the
index. Each hit's `name` is what you indexed the document under, for example a
message id. `IndexMode.WITH_CONTENT` keeps the text in the index, so results can carry it.
`WITHOUT_CONTENT` keeps only what a query needs to match, which suits you when
the content lives in a Thread or a Store and `name` points at it.

### Batch your writes

Each commit writes the changed fragments and syncs them, so a commit per document
costs a round of network writes per document:

```ts
await search.beginTransaction(handle);
for (const m of batch) await search.addDocument(handle, m.id, m.text);
await search.commit(handle);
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

The library caches encrypted chunks of Store files, an index among them, in
memory (32 MiB by default, `setup({ memoryCacheBytes })`). To keep them across
reloads, store them on the device:

```ts
import { IndexedDbDeviceStore, setupAuto } from "@simplito/privmx-webendpoint";

await setupAuto({
    deviceStore: new IndexedDbDeviceStore(),
    cache: { chunks: "device", chunksDeviceBytes: 256 * 1024 * 1024 },
});
```

The cache holds ciphertext only, but it reveals which files the user read, so on
a shared device call `Endpoint.clearCache()` when the user logs out.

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
    undefined,
    undefined,
    [grant],
);
```

The two `undefined` arguments are the policies and the empty-room TTL.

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
    onRemoteStreamTrack: (event) => attachToVideoElement(event.track),
    onRemoteData: (bytes, error) => {
        if (!error) handleDataChannelBytes(bytes);
    },
});

const available  = await streams.listStreams(roomId);
const subscriber = await streams.createSubscriberStream(
    roomId,
    available.map((s) => ({ streamId: s.id })),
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

Three things come up in every project, so the SDK ships them. Import from the
package root.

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
uint8ToStr(message.data);
deserializeObject(message.privateMeta);
```

**Put a stream pipeline together.** `progressStream(onBytes)` counts bytes as
they pass, and `takeStream(n)` cuts a stream off after `n` bytes. Both fit
anywhere in a `pipeThrough` chain. See [Files of any size](#4-files-of-any-size).

---

## Examples

Three runnable apps live in [`example/`](example). They install the SDK built
from this repo. From the repo root, build it, start a local Bridge (Docker), and
run an example:

```bash
npm run build && npm run build-package
scripts/example_bridge
cd example/group-chat && npm install && npm run dev
```

After rebuilding the SDK, run `npm run update-sdk` in the example.

| Example | What it is |
| --- | --- |
| [`example/vite`](example/vite) | The smallest complete app. Connect, make a Thread, send a message. |
| [`example/group-chat`](example/group-chat) | A chat for two, with one Group given to a Thread and a Search Index, and membership changes you can watch. |
| [`example/secure-intake`](example/secure-intake) | Anonymous submissions to a team, on GroupClient: subject, published key, anonymous writer. Sealed files, ranged reads, and a store that reads nothing. |

---

## Loading the WASM assets

The assets are exported at `@simplito/privmx-webendpoint/assets/*`. Pick the
strategy that fits your setup:

**A. Zero-config (recommended, any bundler)**: Vite / webpack 5 / Rollup / Parcel / Next:

```ts
import { setupAuto } from "@simplito/privmx-webendpoint";
await setupAuto();
```

`setupAuto()` is ESM-only (it relies on `import.meta.url`).

> **Vite users:** exclude the SDK from pre-bundling so `import.meta.url` resolves
> the assets against the real package location:
> ```ts
> optimizeDeps: { exclude: ["@simplito/privmx-webendpoint"] }
> ```
> See [`example/vite/vite.config.ts`](example/vite/vite.config.ts) for the full setup.

**B. Per-asset URLs**, for explicit control (any unset URL falls back to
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

**C. Copy to a served directory**, without a bundler or for static hosting:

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
| `endpoint-wasm-module.wasm` | The C++ core (~8 MB; serve gzip/brotli) |
| `privmx-worker.js` | E2EE web worker (streaming) |

Framework copy snippets (for strategy C): **Vite**:
[`vite-plugin-static-copy`](https://www.npmjs.com/package/vite-plugin-static-copy);
**Next.js**: copy into `public/` in a `postinstall`, call `setup()` client-side only;
**webpack**: `CopyWebpackPlugin`.

---

## Receiving events

Every connection has a **single event manager** (`connection.getEventManager()`)
that runs the event loop and dispatches to **typed** callbacks. One `subscribe()`
call takes events from any container: Threads, Stores, Inboxes, KVDBs, Streams,
Groups, custom events, user and Context membership, and connection state.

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
    callbacks: [(e) => console.log(e.data)],
  }),
  createStoreSubscription({
    type: Types.StoreEventType.FILE_CREATE,
    selector: Types.StoreEventSelectorType.STORE_ID,
    id: storeId,
    callbacks: [(e) => console.log(e.data)],
  }),
]);

await events.unsubscribe(ids);
```

Build each entry with the typed `create*Subscription` helper for the container you
want (`createThreadSubscription`, `createStoreSubscription`,
`createInboxSubscription`, `createKvdbSubscription`, `createStreamSubscription`,
`createGroupSubscription`, `createGroupCustomEventSubscription`,
`createEventSubscription`, `createUserEventSubscription`,
`createConnectionSubscription`). `PrivmxClient` exposes the same
`getEventManager()`. See the [example](example/vite) and the API reference.

To drive the loop yourself instead, build a subscription query, subscribe, and
read the global queue:

```ts
import { Endpoint, Types } from "@simplito/privmx-webendpoint";

const query = await threadApi.buildSubscriptionQuery(
  Types.ThreadEventType.MESSAGE_CREATE,
  Types.ThreadEventSelectorType.THREAD_ID,
  threadId,
);
await threadApi.subscribeFor([query]);

const queue = await Endpoint.getEventQueue();
for await (const event of queue) {
  console.log(event.channel, event.type, event.data);
}
```

The loop ends when `queue.emitBreakEvent()` fires (`queue.waitEvent()` reads one
event at a time). Use one of the two, not both: the event manager, which
`GroupClient` (`onChange`, `onSignal`) also runs, and a second reader of the raw
queue take events from each other.

---

## Error handling

API methods reject with **`NativeError`** for server/crypto failures. Branch on the
exported error-code constants instead of matching message strings:

```ts
import { NativeError, StoreErrorCode } from "@simplito/privmx-webendpoint";

try {
  await storeApi.closeFile(handle);
} catch (e) {
  if (!(e instanceof NativeError) || e.code !== StoreErrorCode.FILE_VERSION_MISMATCH) throw e;
  await reopenAndRetry();
}
```

`FILE_VERSION_MISMATCH` means someone updated the file concurrently: open it
again and retry.

`NativeError` carries `code` (number), `scope` (`"Core"`, `"Store"`, …) and
`fullMessage`. Code constants are exported per scope: `CoreErrorCode`,
`ConnectionErrorCode`, `ThreadErrorCode`, `StoreErrorCode`, `InboxErrorCode`,
`KvdbErrorCode`, `LockErrorCode`, `SearchErrorCode`, `GroupErrorCode`,
`EventErrorCode`, `StreamRoomErrorCode`.

The checks `GroupClient` makes itself (who created a Group, its exact members,
whether its history verified) reject with `GroupClientError`, a `NativeError`
with a `GroupErrorCode`. `GROUP_WRONG_CREATOR` and `GROUP_HISTORY_FORK` mean
someone else created a Group under your subject or PrivMX Bridge served another
history. Treat both as attacks: never retry them. See
[Errors](https://docs.privmx.dev/docs/latest/start/errors).

---

## Logging

The library is **silent by default**. Opt into diagnostics (or pipe logs to your own
sink) with `setEndpointLogger`:

```ts
import { setEndpointLogger } from "@simplito/privmx-webendpoint";

setEndpointLogger({ level: "warn" });
setEndpointLogger({ sink: (lvl, label, args) => myLogger.log(label, ...args) });
```

The levels are `"silent"`, `"error"`, `"warn"`, `"info"` and `"debug"`.

---

## Lifecycle

```
setup()  -->  connect() / connectPublic()  -->  connection.getXApi()  -->  …work…  -->  connection.disconnect()
 (once)        (per session)                   (cached per connection)            (frees all APIs + WASM objects)
```

`disconnect()` invalidates every API created from that connection (including stream
sessions and the E2EE worker), so you clean up nothing per API. Calling a method
on an API after disconnect throws.

Before you ship, go through the
[Production Checklist](https://docs.privmx.dev/docs/latest/start/production-checklist).

---

## Packaging

The package is **ESM-only** (`"type": "module"`) and tree-shakeable, with `.js`
extensions on all internal imports so it resolves under native Node and every
bundler, and `import.meta.url`-based asset loading via `setupAuto()`. Use it
from a bundler (Vite, webpack 5, Rollup, Next, …) or native ESM; there is no
CommonJS `require` build. For `<script>`-tag / non-bundler usage, a standalone
browser bundle is available at `dist/bundle/privmx-endpoint-web.js`.

The older file helpers (`FileUploader`, `StreamReader`, `downloadFile`) in
`@simplito/privmx-webendpoint/extra` still work. In new code use the methods on
`StoreApi`, `InboxApi` and `GroupApi`, which stream, take an `AbortSignal`, and
close their own handles.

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

**Release vs debug.** Release is `-O3 -flto`, `ASSERTIONS=0`, `SAFE_HEAP=0`. A debug
build (`npm run build:debug` or `PRIVMX_BUILD_TYPE=debug npm run build:wasm`) swaps in
`-O0 -g -gsource-map` (C++ source-mapped in DevTools), `ASSERTIONS=2`, `SAFE_HEAP=1`,
`STACK_OVERFLOW_CHECK=2`, and `-DDEBUG`. Debug builds are larger and slower, so keep them local.

---

## Testing

**Unit (Vitest):**

```bash
npm test
```

**End-to-end (Playwright + Docker).** `tests/compose.yaml` brings up Janus,
Coturn and MongoDB. The test fixture starts a Bridge container per worker.

```bash
cd tests && docker compose up -d && cd ..
npm run test:e2e
npm run test:e2e:manybrowsers
```

The first command starts the media servers and the database. `test:e2e` runs in
Chromium, and `test:e2e:manybrowsers` in every browser.

**Lint & format** (oxlint + oxfmt; clang-format for C++):

```bash
npm run lint
npm run docs:check
npm run lint:clang-format
npm run format
```

`docs:check` checks that every public symbol is documented and every link resolves.

---

## License

Licensed under the **PrivMX Free License**. Copyright © Simplito. All rights reserved.
