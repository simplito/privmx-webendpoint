/**
 * The sender: somebody with a link and no account.
 *
 * It holds a *public* connection - `connectPublic`, no key registered anywhere,
 * nothing to log in with - and seals for the Group using only what the link
 * carries: the Context, the Group's subject and its published public key.
 * `anonymousWriter` checks only that the key names the Group of that subject;
 * sealing itself makes no server call at all, so the Bridge never learns that a
 * submission happened; the ciphertext goes straight to the blind store.
 *
 * What it cannot do is as instructive as what it can: it cannot read back what
 * it sealed, and it cannot send a Group custom event - notifications require
 * membership.
 */
import {
    Endpoint,
    id,
    progressStream,
    strToUint8,
    type Connection,
    type GroupOutsider,
} from "@simplito/privmx-webendpoint";
import { publicEndpoint } from "./server";
import * as store from "./store";
import { log } from "./log";
import type { IntakeLink } from "./Member";

const enc = strToUint8;

export class Anonymous {
    private connection: Connection | undefined;
    private writer: GroupOutsider | undefined;
    /** The whole "link": everything an outsider needs, all of it public. */
    link: IntakeLink | undefined;

    status = "not connected";
    hintText = "";

    private listeners = new Set<() => void>();
    private version = 0;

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

    get ready(): boolean {
        return !!this.writer;
    }

    /** Opens an account-less session. No registration, no key of our own. */
    async connect(): Promise<void> {
        const { bridgeUrl, solutionId } = publicEndpoint();
        this.connection = await Endpoint.connectPublic(solutionId, bridgeUrl);
        this.status = "public session (no account)";
        this.emit();
        log("sender", "connected with connectPublic - no user, no key registered");
    }

    /**
     * Receives the intake link out of band, exactly as a real sender would, and
     * turns it into a writer. `anonymousWriter` compares only the key's
     * `groupId` with the Group of `subject`, so it refuses a key copied from
     * another Group. It does not check the key itself: whoever writes the link
     * chooses it, so the link must reach the sender over a channel the team
     * controls.
     */
    async useLink(link: IntakeLink): Promise<void> {
        if (!this.connection) throw new Error("not connected");
        const groups = await this.connection.createGroupClient(link.contextId);
        this.writer = await groups.anonymousWriter(link.subject, link.key);
        this.link = link;
        this.emit();
    }

    /**
     * Seals a note, and optionally a file, for the Group and leaves both in the
     * store. The file name rides inside the note envelope, so the store cannot
     * read it either.
     */
    async send(text: string, file?: File): Promise<string> {
        if (!this.writer) throw new Error("no link yet");
        const submissionId = store.newId();
        // Every value is bound to subject + place: this submission's form, and
        // its file. Moved to another submission, it no longer opens.
        const at = (part: string) => ["submission", id(submissionId), part];

        const note = await this.writer.encrypt(
            at("form"),
            enc(JSON.stringify({ text, fileName: file?.name })),
        );

        let fileEnvelope: Uint8Array | undefined;
        let fileCipher: Uint8Array | undefined;
        if (file) {
            // One pipeline: the file is read, sealed and collected without ever
            // holding the plaintext twice, and progress is just another stage.
            const sealer = this.writer.encryptFile(at("file"));
            fileCipher = new Uint8Array(
                await new Response(
                    file
                        .stream()
                        .pipeThrough(
                            progressStream((sent) =>
                                this.hint(`sealing… ${Math.round((sent / file.size) * 100)}%`),
                            ),
                        )
                        .pipeThrough(sealer),
                ).arrayBuffer(),
            );
            // Keep both: the envelope is a header without which nobody opens the
            // ciphertext - not even a member of the Group.
            fileEnvelope = await sealer.envelope;
            log(
                "sender",
                `sealed ${file.name}: ${file.size} B plain → ${fileCipher.length} B cipher`,
            );
        }

        store.put({ id: submissionId, note, fileEnvelope, fileCipher, at: Date.now() });
        this.hint("sent - and we cannot read it back, only the team can");
        log(
            "sender",
            `sent ${submissionId.slice(0, 8)}… straight into the store; the Bridge saw nothing`,
        );
        return submissionId;
    }
}
