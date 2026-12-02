/**
 * One member of the receiving team. Everything it does with PrivMX goes through
 * the Group of the intake box, opened by its subject with `connection.createGroupClient()` -
 * there is no Thread, Store, Inbox, Kvdb or Search anywhere in this demo.
 * Deliberately React-free; the pane subscribes to it.
 */
import {
    Endpoint,
    GroupErrorCode,
    IndexedDbPinStore,
    NativeError,
    Types,
    deserializeObject,
    id,
    strToUint8,
    uint8ToStr,
    type Connection,
    type Group,
    type GroupClient,
    type Place,
    type Subject,
} from "@simplito/privmx-webendpoint";
import { registerUser } from "./server";
import * as store from "./store";
import { log } from "./log";

/** Channel for the "something arrived" pointers members send each other. */
const CHANNEL = "submissions";
/** Ranged reads ask the store for this much at a time. */
export const READ_BLOCK = 1 << 18; // 256 KiB

// Shipped by the SDK, so the demo does not reinvent them.
const enc = strToUint8;
const dec = uint8ToStr;
const json = (b: Uint8Array): any => {
    try {
        return deserializeObject(b);
    } catch {
        return {};
    }
};

/** Where each value lives under the Group's subject. Every envelope is bound to its place. */
const place = {
    form: (submissionId: string): Place => ["submission", id(submissionId), "form"],
    file: (submissionId: string): Place => ["submission", id(submissionId), "file"],
    reply: (submissionId: string, replyId: string): Place => [
        "submission",
        id(submissionId),
        "reply",
        id(replyId),
    ],
};

/**
 * Everything an outsider needs to write to the intake box, all of it public:
 * the Context, the Group's subject, and the key the Group published.
 */
export interface IntakeLink {
    contextId: string;
    subject: Subject;
    key: Types.GroupPublicKey;
}

/** What a member could establish about one stored item. */
export interface Opened {
    text: string;
    fileName?: string;
    fileSize?: number;
    /**
     * A submission, read with `decryptAnonymous`: there is no author to show,
     * and nobody's name ever goes next to it.
     */
    anonymous: boolean;
    /** A member's reply, read with `decrypt`: the author the core verified against `expectedAuthor`. */
    author: string;
    /** Set instead of the rest when the envelope would not open for this member. */
    error?: string;
}

/** Result of a ranged, seeked read - the numbers the demo is actually about. */
export interface SliceRead {
    text: string;
    from: number;
    fetched: number;
    total: number;
    complete: boolean;
}

export class Member {
    connection!: Connection;
    groups!: GroupClient;
    contextId!: string;
    me!: Types.UserWithPubKey;

    /** The Group of this team's intake box, by subject. The ID follows from it; no server row names it. */
    readonly subject: Subject;
    group: Group | undefined;
    /** What the sender gets: published once the Group exists. */
    link: IntakeLink | undefined;

    status = "offline";
    dot: "" | "on" | "warn" = "";
    hintText = "";
    /** Decrypted items, by store id. One that would not open keeps its error. */
    opened = new Map<string, Opened>();

    private unsubscribe: (() => Promise<void>) | undefined;
    private unwatchStore: (() => void) | undefined;

    private listeners = new Set<() => void>();
    private version = 0;

    constructor(readonly userId: string) {
        this.subject = ["secure-intake", "inbox", id(userId)];
    }

    subscribe = (notify: () => void): (() => void) => {
        this.listeners.add(notify);
        return () => {
            this.listeners.delete(notify);
        };
    };

    getVersion = (): number => this.version;

    private emit(): void {
        this.version++;
        this.listeners.forEach((notify) => notify());
    }

    hint(text: string): void {
        this.hintText = text;
        this.emit();
    }

    private setStatus(text: string, dot: "" | "on" | "warn"): void {
        this.status = text;
        this.dot = dot;
        this.emit();
    }

    // --- connection --------------------------------------------------------

    /** Generates (or reuses) this user's key and connects. */
    async connect(): Promise<void> {
        const crypto = await Endpoint.createCryptoApi();
        const storageKey = `privmx-intake-key:${this.userId}`;
        const privateKey = localStorage.getItem(storageKey) ?? (await crypto.generatePrivateKey());
        localStorage.setItem(storageKey, privateKey);
        const pubKey = await crypto.derivePublicKey(privateKey);
        const { bridgeUrl, solutionId, contextId } = await registerUser({
            userId: this.userId,
            pubKey,
        });

        this.contextId = contextId;
        this.me = { userId: this.userId, pubKey };
        this.connection = await Endpoint.connect(privateKey, solutionId, bridgeUrl);
        // Before any Group API: what this device verified about each Group survives a reload.
        await this.connection.setPinStore(
            new IndexedDbPinStore(`secure-intake-pins-${this.userId}`),
        );
        // Group checks trust the user verifier: with no server of our own, trust each user's first key.
        await this.connection.useKeyContinuity();
        this.groups = await this.connection.createGroupClient(contextId);

        this.setStatus("connected", "warn");
        log(this.userId, `connected (public key ${pubKey.slice(0, 10)}…)`);
    }

    // --- the Group ---------------------------------------------------------

    /**
     * Opens this team's intake Group, if it exists. The subject was known
     * before the Group (it is the team's name), so `open` checks that *we*
     * created it: a Group someone else made under this subject fails with
     * `GROUP_WRONG_CREATOR` instead of being used.
     */
    async findGroup(): Promise<boolean> {
        try {
            this.group = await this.groups.open(this.subject, { createdBy: this.userId });
        } catch (e) {
            // Only "nobody created it yet" leads to create. Anything else, such as
            // GROUP_WRONG_CREATOR (someone took the subject), is an error to show.
            if (!(e instanceof NativeError) || e.code !== GroupErrorCode.GROUP_DOES_NOT_EXIST)
                throw e;
            log(this.userId, "no intake Group of ours yet");
            this.setStatus("no Group to receive for", "warn");
            return false;
        }
        await this.enter();
        return true;
    }

    /**
     * Creates the Group that receives everything sent to this intake box. If
     * anyone else got there first, this fails with `GROUP_ALREADY_EXISTS` -
     * never "open whatever is there".
     */
    async createGroup(): Promise<void> {
        this.group = await this.groups.create(this.subject, [{ user: this.me, role: "manager" }], {
            privateMeta: enc(JSON.stringify({ name: "Intake recipients" })),
        });
        log(this.userId, `created group ${this.group.groupId}`);
        await this.enter();
    }

    /** Publishes the link, opens whatever is already in the store, and starts listening. */
    private async enter(): Promise<void> {
        await this.refreshLink();
        this.opened.clear();
        this.unwatchStore ??= store.subscribe(() => void this.openNew());
        await this.openNew();

        if (!this.unsubscribe && this.group) {
            // Member-to-member pointers travel through PrivMX, sealed with the
            // Group key. The anonymous submissions cannot come this way - sending
            // requires membership - so the store announces those itself.
            this.unsubscribe = await this.group.onSignal(CHANNEL, (signal) => {
                // Only signals that opened arrive here; the pointer is checked again when the item is read.
                const pointer = json(signal.data).id;
                log(this.userId, `pointer to ${String(pointer).slice(0, 8)}… over PrivMX`);
                void this.open(pointer);
            });
        }
        this.setStatus("receiving", "on");
    }

    /** The key to hand out, verified to be the key of the Group we created under this subject. */
    async refreshLink(): Promise<void> {
        const key = await this.groups.publicKeyOf({
            subject: this.subject,
            createdBy: this.userId,
        });
        this.link = { contextId: this.contextId, subject: this.subject, key };
        this.emit();
    }

    // --- submissions -------------------------------------------------------------

    /** Opens everything in the store this member has not opened yet. */
    private async openNew(): Promise<void> {
        for (const item of store.list()) {
            if (!this.opened.has(item.id)) await this.open(item.id);
        }
    }

    /**
     * Opens one item. What kind of envelope it is follows from where it sits in
     * our data, not from anything in the envelope: a submission was written
     * with no account and is read with `decryptAnonymous`, which has no author
     * to report; a reply was written by a member and is read with `decrypt`,
     * which checks the author the store names next to it.
     */
    async open(itemId: string, force = false): Promise<Opened | undefined> {
        const item = store.get(itemId);
        if (!item || !this.group || (this.opened.has(itemId) && !force))
            return this.opened.get(itemId);
        let result: Opened;
        try {
            if (item.parent) {
                if (!item.author) throw new Error("a reply with no author named next to it");
                const reply = await this.group.decrypt(
                    place.reply(item.parent, item.id),
                    item.note,
                    {
                        expectedAuthor: item.author,
                    },
                );
                result = {
                    text: json(reply.data).text ?? "",
                    anonymous: false,
                    author: reply.author.userId,
                };
            } else {
                const submission = await this.group.decryptAnonymous(
                    place.form(item.id),
                    item.note,
                );
                const body = json(submission.data);
                result = {
                    text: body.text ?? "",
                    fileName: body.fileName,
                    fileSize: item.fileCipher?.length,
                    anonymous: true,
                    author: "",
                };
            }
        } catch (e) {
            result = { text: "", anonymous: false, author: "", error: (e as Error).message };
        }
        this.opened.set(itemId, result);
        this.emit();
        return result;
    }

    /** Seals a reply as this member - signed, so readers learn who wrote it. */
    async comment(parent: string, text: string): Promise<void> {
        if (!this.group) throw new Error("no Group yet");
        const replyId = store.newId();
        const note = await this.group.encrypt(
            place.reply(parent, replyId),
            enc(JSON.stringify({ text })),
        );
        // The store keeps who wrote it, as your server would; the reader holds
        // the envelope to that name with `expectedAuthor`.
        store.put({ id: replyId, note, parent, author: this.userId, at: Date.now() });
        // The pointer goes through PrivMX; the bytes stay in the store.
        await this.group.signal(CHANNEL, enc(JSON.stringify({ id: replyId })));
        this.hint("reply sealed, pointer sent over PrivMX");
    }

    /**
     * Reads `length` plaintext bytes starting at `from`, fetching only the
     * ciphertext that carries them: `openAnonymousFile` maps the plaintext range
     * onto `cipherRange`, and everything outside it is never asked for.
     */
    async readSlice(itemId: string, from: number, length: number): Promise<SliceRead> {
        const item = store.get(itemId);
        if (!this.group) throw new Error("no Group yet");
        if (!item?.fileEnvelope || !item.fileCipher)
            throw new Error("this submission carries no file");
        const total = item.fileCipher.length;

        const reader = await this.group.openAnonymousFile(place.file(itemId), item.fileEnvelope, {
            from,
            length,
        });
        // The whole saving is here: one ranged fetch, exactly what the reader asked for.
        const { offset, length: cipherLength = READ_BLOCK } = reader.cipherRange;
        const block = store.range(itemId, offset, cipherLength);
        const plain = await new Response(
            new Blob([block as BlobPart]).stream().pipeThrough(reader.stream),
        ).arrayBuffer();

        // Seeking gives up the truncation guarantee, so `complete` is false here.
        const info = await reader.info;
        log(
            this.userId,
            `read ${length} B at ${from}: skipped ${offset} B of ciphertext, fetched ${block.length} of ${total} B`,
        );
        return {
            text: dec(new Uint8Array(plain)),
            from,
            fetched: block.length,
            total,
            complete: info.complete,
        };
    }

    /**
     * Reads a whole sealed file back, in order and without seeking - the only
     * way `info.complete` can answer whether all of it arrived.
     */
    async readWhole(itemId: string): Promise<{ blob: Blob; name: string; complete: boolean }> {
        const item = store.get(itemId);
        if (!this.group) throw new Error("no Group yet");
        if (!item?.fileEnvelope || !item.fileCipher)
            throw new Error("this submission carries no file");
        const reader = await this.group.openAnonymousFile(place.file(itemId), item.fileEnvelope);

        // Ranged pulls out of the store, straight through the decryptor: the
        // store only hands over a block when the reader is ready for it.
        let at = 0;
        const ciphertext = new ReadableStream<Uint8Array>({
            pull(controller) {
                const block = store.range(itemId, at, READ_BLOCK);
                at += block.length;
                if (block.length) controller.enqueue(block);
                else controller.close();
            },
        });
        const blob = await new Response(ciphertext.pipeThrough(reader.stream)).blob();

        const info = await reader.info;
        const name = this.opened.get(itemId)?.fileName ?? "submission.bin";
        log(this.userId, `read all of ${name}: ${blob.size} B, complete=${info.complete}`);
        return { blob, name, complete: info.complete };
    }
}
