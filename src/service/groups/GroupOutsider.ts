/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { sealGroupFile, type GroupFileSealer } from "../fileStreams.js";
import type { Subject, Place, ClientRecipient } from "./types.js";
import { join, Core } from "./internal.js";

/**
 * A Group as seen by someone who is not in it: they can write to it and read
 * nothing, not even what they wrote. From {@link GroupClient.openAsOutsider}
 * (signed as the caller) or {@link GroupClient.anonymousWriter} (unsigned, from
 * a published key, with no request to the Bridge).
 */
export class GroupOutsider {
    /** @internal */
    constructor(
        private readonly core: Core,
        private readonly groupId: string,
        private readonly subject: Subject,
        private readonly groupPubKey?: string,
    ) {}

    /** Encrypts `data` at `place` for the Group: signed as the caller from {@link GroupClient.openAsOutsider}, unsigned from {@link GroupClient.anonymousWriter}. The writer reads nothing back. A Group named by its subject in `opts.alsoFor` must be visible to the caller (its member, or created with `visibleTo: "context"`). */
    async encrypt(
        place: Place,
        data: Uint8Array,
        opts: { alsoFor?: ClientRecipient[] } = {},
    ): Promise<Uint8Array> {
        const location = join(this.subject, place);
        if (this.groupPubKey !== undefined) {
            if (opts.alsoFor?.length)
                throw new TypeError("an anonymous writer has no further recipients");
            return this.core.api.encryptAnonymously(this.groupId, this.groupPubKey, location, data);
        }
        return this.core.api.encryptAsOutsider(
            this.core.contextId,
            this.groupId,
            location,
            data,
            await this.core.alsoFor(opts.alsoFor),
        );
    }

    /** A sealer to pipe a file through, at once: `file.stream().pipeThrough(writer.encryptFile(place))`. */
    encryptFile(place: Place, opts: { alsoFor?: ClientRecipient[] } = {}): GroupFileSealer {
        const location = join(this.subject, place);
        const api = this.core.api;
        if (this.groupPubKey !== undefined) {
            if (opts.alsoFor?.length)
                throw new TypeError("an anonymous writer has no further recipients");
            return api.sealFileAnonymously({
                groupId: this.groupId,
                groupPubKey: this.groupPubKey,
                location,
            });
        }
        return sealGroupFile(
            api,
            this.core
                .alsoFor(opts.alsoFor)
                .then((options) =>
                    api.beginFileEncryptionAsOutsider(
                        this.core.contextId,
                        this.groupId,
                        location,
                        options,
                    ),
                ),
        );
    }
}
