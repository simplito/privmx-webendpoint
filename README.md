# PrivMX Web Endpoint

[![npm](https://img.shields.io/npm/v/@simplito/privmx-webendpoint.svg)](https://www.npmjs.com/package/@simplito/privmx-webendpoint)
[![license](https://img.shields.io/badge/license-PrivMX%20Free-blue.svg)](#license)

PrivMX Web Endpoint adds end-to-end encryption to your browser app. The library
encrypts and decrypts all data on the user's device, and
[PrivMX Bridge](https://docs.privmx.dev/docs/latest/start/privmx-bridge), the
server, stores only ciphertext. You put users in a **Group**, encrypt data for
the Group, and every member reads it.

The core is the PrivMX Endpoint C++ library compiled to WebAssembly. This
package wraps it in a typed TypeScript API.

**[Documentation](https://docs.privmx.dev/docs/latest/start/installation?lang=js)** ·
**[Quick Start](https://docs.privmx.dev/docs/latest/start/quick-start)** ·
**[API Reference](https://docs.privmx.dev/docs/latest/reference/webendpoint/core/connection)** ·
**[Examples](#examples)**

<img src="docs/diagrams/concepts.svg" alt="A Solution in PrivMX Bridge holds a Context with users. Users are members of a Group, which gets access to containers and encrypts envelopes, files, and sequences kept in your storage. A Space shares one key between Groups." width="100%">

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [First App](#first-app)
- [Groups](#groups)
- [Ready-to-Use Modules](#ready-to-use-modules)
- [Events](#events)
- [Errors](#errors)
- [Configuration](#configuration)
- [Production Checklist](#production-checklist)
- [Examples](#examples)
- [Development](#development)
- [License](#license)

## Requirements

- A running PrivMX Bridge with a Context and registered users. To start one in
  Docker, follow the [Quick Start](https://docs.privmx.dev/docs/latest/start/quick-start).
- A web app built with a bundler, for example Vite, webpack 5, Rollup, Parcel,
  or Next.js. The package is ESM only.
- A page served with the cross-origin isolation headers (see
  [Installation](#installation)).

The library runs in **browsers only**. It uses WebAssembly and Web Workers, so
it does not run in Node.js.

## Installation

Install the package from npm:

```bash
npm install @simplito/privmx-webendpoint
```

The core runs on worker threads that share memory through `SharedArrayBuffer`.
Browsers allow it only on a cross-origin isolated page, so serve these two
headers on the page and on the library's scripts:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

In Vite, set them in `vite.config.ts`, and exclude the package from
pre-bundling so `setupAuto()` finds its assets:

```js
const crossOriginIsolation = {
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
    server: { headers: crossOriginIsolation },
    preview: { headers: crossOriginIsolation },
    optimizeDeps: { exclude: ["@simplito/privmx-webendpoint"] },
});
```

For Next.js, Express, and Nginx, see
[Installation](https://docs.privmx.dev/docs/latest/start/installation?lang=js#serving-the-required-headers).

## First App

The app below connects to PrivMX Bridge, creates a Group for a note, and
encrypts the note's body for the Group:

```ts
import { Endpoint, IndexedDbPinStore, id, setupAuto, strToUint8 } from "@simplito/privmx-webendpoint";

// 1. Load the WebAssembly core, once per page.
await setupAuto();

// 2. Connect as a user registered in the Context.
const connection = await Endpoint.connect(privateKey, solutionId, bridgeUrl);

// 3. Right after connecting, before any Group API: remember what was verified,
//    and decide who vouches for users' keys.
await connection.setPinStore(new IndexedDbPinStore());
await connection.setUserVerifier({ verify: async (requests) => askYourServer(requests) });

// 4. Create a Group named by the note it protects.
const client = await connection.createGroupClient(contextId);
const note = await client.create(["my-app", "note", id(noteId)], [
    { user: me, role: "manager" },
    { user: dana, role: "user" },
]);
await myDb.notes.insert({ noteId, createdBy: note.createdBy });

// 5. Encrypt the body. Your storage only ever sees the envelope.
const envelope = await note.encrypt(["body"], strToUint8("Hello, Group!"));
```

Another member's device opens the same Group from the stored record and
decrypts the body:

```ts
const note = await client.open(["my-app", "note", id(noteRow.noteId)], {
    createdBy: noteRow.createdBy,
});
const body = await note.decrypt(["body"], envelope, { expectedAuthor: row.authorId });
console.log(body.author.userId, body.data);
```

The library checks the Group's creator against its signed history, and checks
that the envelope belongs to this note and comes from the expected author. A
server that swaps any of them gets an error, not a decrypted value.

`setUserVerifier` asks your server whether a public key belongs to a user. With
no server of your own, call `connection.useKeyContinuity()` instead: it trusts
the first key it sees for each user. To learn more, go to
[Managing Users](https://docs.privmx.dev/docs/latest/start/managing-users).

The full walkthrough, with a runnable Vite project, is in
[First App](https://docs.privmx.dev/docs/latest/start/first-app?lang=js).

## Groups

A Group is a list of users with a key of its own. You use it in two ways:
encrypt data for it directly, as above, or give it access to a
[Ready-to-Use Module](#ready-to-use-modules).

<img src="docs/diagrams/groups.svg" alt="Four members share one Group, and the Group is granted to containers. The Group key sits at the top of a key tree, and each member opens one path to it." width="100%">

| Topic | What you get | Docs |
| --- | --- | --- |
| Subjects and places | A Group named by the entity it serves, and every value bound to its place in your data | [Subjects and Places](https://docs.privmx.dev/docs/latest/start/subjects-and-places) |
| Members and roles | `add`, `remove`, `setRoles`, and eight signed rules for who changes what | [Groups](https://docs.privmx.dev/docs/latest/start/groups) |
| Encryption | `encrypt` and `decrypt`, also for other Groups with `alsoFor` | [Group Encryption](https://docs.privmx.dev/docs/latest/start/group-encryption) |
| Files | Streamed `encryptFile` and `openFile`, with ranged reads | [Group Files](https://docs.privmx.dev/docs/latest/start/group-files) |
| Spaces | One key for several Groups that read the same records | [Spaces](https://docs.privmx.dev/docs/latest/start/spaces) |
| Writers outside the Group | Other users and anonymous senders who write but read nothing back | [Group Writers](https://docs.privmx.dev/docs/latest/start/group-writers) |
| Signals and changes | Live `onSignal` and `onChange` events | [Group Events](https://docs.privmx.dev/docs/latest/start/group-events) |

Removing a member moves the Group to a new key, which locks the member out of
everything written after. Adding a member changes no key, and the new member
reads what the Group wrote before.

Files go through a Group as streams, so a file larger than memory still works:

```ts
const sealer = chat.encryptFile(["scan", id(scanId)]);
await file.stream().pipeThrough(sealer).pipeTo(myBucket.upload(scanId));
await myDb.scans.insert({ scanId, envelope: await sealer.envelope });
```

`GroupClient` builds on `GroupApi` (`connection.getGroupApi()`), which names
Groups by ID. To learn when to use each, go to
[Group APIs](https://docs.privmx.dev/docs/latest/start/group-apis).

## Ready-to-Use Modules

The modules store data on PrivMX Bridge. Choose one by the shape of your data:

| You need | Module | API | Docs |
| --- | --- | --- | --- |
| A conversation or a feed | Thread | `getThreadApi()` | [Threads](https://docs.privmx.dev/docs/latest/start/threads) |
| Files of any size | Store | `getStoreApi()` | [Stores](https://docs.privmx.dev/docs/latest/start/stores) |
| Submissions from outside the Context | Inbox | `getInboxApi()` | [Inboxes](https://docs.privmx.dev/docs/latest/start/inboxes) |
| Records under keys | KVDB | `getKvdbApi()` | [KVDBs](https://docs.privmx.dev/docs/latest/start/kvdbs) |
| Full-text search over encrypted documents | Search Index | `getSearchApi()` | [Search](https://docs.privmx.dev/docs/latest/start/search) |
| Live audio and video | Stream Room | `getStreamApi()` | [Streams](https://docs.privmx.dev/docs/latest/start/streams) |

Every module takes a list of Groups as its last argument. Each Group member
reads the container, and a removal from the Group re-keys it on the next write:

```ts
import { strToUint8 } from "@simplito/privmx-webendpoint";

const groups  = await connection.getGroupApi();
const threads = await connection.getThreadApi();
const grant   = await groups.grantFor(groupId, "user");

const threadId = await threads.createThread(
    contextId, [me], [me], publicMeta, privateMeta, undefined, [grant],
);
await threads.sendMessage(threadId, new Uint8Array(), new Uint8Array(), strToUint8("Hello"));
```

`publicMeta` is readable by PrivMX Bridge, and `privateMeta` and the data are
encrypted. To learn what belongs where, go to
[Public and Private Meta](https://docs.privmx.dev/docs/latest/start/public-private-meta).

A Store uploads a file in one streamed call:

```ts
const store  = await connection.getStoreApi();
const fileId = await store.uploadFile({
    storeId, file,
    onProgress: (sent) => setPct(sent / file.size),
    signal,                                  // cancelling deletes the partial upload
});
```

A Search Index keeps its index encrypted in PrivMX Bridge, and the search engine
runs on the user's device. PrivMX Bridge never sees documents, search terms, or
results.

<img src="docs/diagrams/search.svg" alt="The search engine runs on the user's device. It fetches only the encrypted index fragments a query needs from PrivMX Bridge and uploads only the changed fragments on commit." width="100%">

## Events

`connection.getEventManager()` runs the event loop and calls typed callbacks:

```ts
import { Types, createThreadSubscription } from "@simplito/privmx-webendpoint";

const events = await connection.getEventManager();
const ids = await events.subscribe([
    createThreadSubscription({
        type: Types.ThreadEventType.MESSAGE_CREATE,
        selector: Types.ThreadEventSelectorType.THREAD_ID,
        id: threadId,
        callbacks: [(e) => console.log(e.data)],   // e.data is a Types.Message
    }),
]);

await events.unsubscribe(ids);
```

Each module has its own `create*Subscription` helper, and one `subscribe` call
takes any mix of them. To learn more, go to
[Events](https://docs.privmx.dev/docs/latest/start/events).

## Errors

Methods reject with `NativeError`. Compare its `code` with the exported
constants, for example `StoreErrorCode` or `GroupErrorCode`:

```ts
import { NativeError, GroupErrorCode, id } from "@simplito/privmx-webendpoint";

try {
    await client.open(["chat-app", "chat", id(chatRow.chatId)], { createdBy: chatRow.createdBy });
} catch (e) {
    if (e instanceof NativeError && e.code === GroupErrorCode.GROUP_WRONG_CREATOR) {
        // someone else created a Group under this subject: never retry
    }
    throw e;
}
```

The list of codes is in [Errors](https://docs.privmx.dev/docs/latest/start/errors).

## Configuration

`setupAuto()` finds the assets inside the installed package. If your bundler
does not resolve package assets, copy `node_modules/@simplito/privmx-webendpoint/assets/*`
to a served folder and call `Endpoint.setup()` instead:

```ts
import { Endpoint, IndexedDbChunkCache } from "@simplito/privmx-webendpoint";

await Endpoint.setup({
    assetsBasePath: "/privmx-assets",
    chunkCache: new IndexedDbChunkCache({ maxBytes: 256 * 1024 * 1024 }),
});
```

| Option | Default | What it does |
| --- | --- | --- |
| `assetsBasePath` | `/` | The folder with the assets |
| `wasmModuleUrl`, `wasmUrl`, `workerUrl` | from `assetsBasePath` | The URL of each asset |
| `workerCount` | `4` | Worker threads of the core, at least 2 |
| `memoryCacheBytes` | 32 MiB | The in-memory cache of downloaded file chunks; `0` turns it off |
| `chunkCache` | none | A cache that keeps downloaded chunks across page reloads |

`IndexedDbChunkCache` holds ciphertext only, but it shows which files the user
read. On a shared device, call `chunkCache.clear()` when the user logs out.

The library logs nothing by default. To turn logs on, call
`setEndpointLogger({ level: "warn" })`.

`connection.disconnect()` frees every API created from the connection.

## Production Checklist

- Serve the cross-origin isolation headers in production too.
- Serve the `.wasm` file (about 6.7 MB) with gzip or brotli compression.
- Keep the management API key on your server. It administers the whole Solution.
- Call `setPinStore` and `setUserVerifier` (or `useKeyContinuity`) right after
  connecting.
- The WebAssembly heap is fixed at 248 MiB. Stream large files instead of
  reading them whole.

The full list is in
[Production Checklist](https://docs.privmx.dev/docs/latest/start/production-checklist).

## Examples

Each example starts a local PrivMX Bridge with `scripts/example_bridge` and runs
with `npm run dev`.

| Example | What it shows |
| --- | --- |
| [`example/vite`](example/vite) | The smallest app: connect, create a Thread, send a message |
| [`example/group-chat`](example/group-chat) | A chat with one Group given to a Thread and a Search Index |
| [`example/secure-intake`](example/secure-intake) | Anonymous submissions to a team, with encrypted files |

## Development

Building the WebAssembly core needs Emscripten, CMake, and clang-format 18. Most
changes touch only TypeScript.

| Command | What it does |
| --- | --- |
| `npm run build` | Full build: WebAssembly core and TypeScript |
| `npm run build:js` | TypeScript only, with the existing core |
| `npm run build:debug` | Debug build of the core, with assertions and source maps |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | End-to-end tests (Playwright and Docker) |
| `npm run lint` | Lint TypeScript |
| `npm run lint:clang-format` | Check the C++ formatting |

The end-to-end tests need `docker compose up -d` in `tests/` first.

## License

Licensed under the **PrivMX Free License**. Copyright © Simplito. All rights reserved.
