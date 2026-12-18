# Secure intake

Anyone with a link can send your team a message and a file that only the team can
open. No account, no login, and nothing readable in transit or at rest.

Built on `GroupClient` (`connection.createGroupClient(contextId)`):
no Thread, no Store, no Inbox, no Search. The only other API in the code is
`CryptoApi`, to generate your key.

```bash
npm run build && npm run build-package  # from the repo root: the SDK
scripts/example_bridge                  # a local Bridge, writes .env.local here
cd example/secure-intake && npm install && npm run dev
```

After rebuilding the SDK, run `npm run update-sdk` here: a plain `npm install`
keeps the old copy in `node_modules`.

## What the two panes show

**Left is you**, a member of the receiving Group. **Right is a sender** who has
the link and nothing else. Press *Open the intake box*, then send something from
the right.

- The Group is named by its **subject**, `["secure-intake", "inbox", id(userId)]`
  (the box of the member who runs it), and its ID follows from it. That name existed before the Group, so you
  open it with `open(subject, { createdBy })`: a Group somebody else made under
  that subject is refused, not used.
- The link carries the Context, the subject and the key from
  `publicKeyOf({ subject, createdBy })`. All of it is public.
- The sender's session comes from `connectPublic`. No user, no registered key.
  `anonymousWriter(subject, key)` compares only the key's `groupId` with the
  Group of `subject`: it refuses a key copied from another Group, but whoever
  writes the link chooses the key, so the link must reach the sender over a
  channel the team controls. The writer's
  `encrypt` and `encryptFile` call **no server**, so the Bridge never learns that
  a submission happened.
- Every value is bound to a **place** under the subject:
  `["submission", id(submissionId), "form"]`, `[..., "file"]`, and
  `[..., "reply", id(replyId)]`. Moved to another submission, an envelope no
  longer opens.
- One read method per kind of envelope, chosen by where the item sits, not by
  anything inside it. A submission is read with `decryptAnonymous` (and its
  file with `openAnonymousFile`): there is no author, and the UI never shows
  one. A member's reply is read with `decrypt` and `expectedAuthor` set to the
  author the store recorded next to it; a different signer fails to open.
- Files are sealed as a stream. *Download* reads every chunk in order, the only
  way to learn whether the file arrived whole. *Peek at 1 MiB* asks the reader
  for `cipherRange` and fetches only that, giving up that check.
- Keep the envelope next to the ciphertext. Without it nobody opens the file,
  including members.

## The storage is not PrivMX

`src/store.ts` is a `Map` standing in for your S3 bucket, and the panel at the
bottom shows everything it can see.

Every envelope starts with a **readable header**: the format version, the kind
of envelope and the Group. That part is public on purpose, because a reader has
to know which key opens the rest, and it is why the first bytes of every
envelope look alike.

Everything that matters is in the **sealed tail**: content, file name, and for a
reply the author's signature. Two submissions with different text share a header
and share nothing after it. The store does know the thread shape (which reply
belongs to which submission) and who it recorded as a reply's author, as your
server would.

That is the architectural point. GroupApi hands you sealed bytes and has no
opinion about where they go.

## Files

| File | Role |
| --- | --- |
| `src/App.tsx` | the two panes and the one button |
| `src/Member.ts` | your side: the Group by subject, the link, opening submissions and replies, reading files |
| `src/Anonymous.ts` | the account-less sender, via `anonymousWriter` |
| `src/store.ts` | the blind store |
| `src/server.ts` | your backend, mimicked in the page - it holds the API key, so read the warning at the top |

`Member` and `Anonymous` are React-free; the panes subscribe to them with
`useSyncExternalStore`.

Left out on purpose: nothing survives a reload, and there is no retry. Anyone
watching your storage still sees that a submission arrived. They cannot read it.
