/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { NativeError } from "../../native/NativeError.js";
/**
 * A check of this layer that failed. It is a `NativeError`, and `code` is a
 * `GroupErrorCode`, as on the errors the core throws for its own checks, so one
 * `instanceof NativeError` and one `switch (e.code)` handle both.
 */
export class GroupClientError extends NativeError {
    constructor(code: number, message: string) {
        super({
            code,
            name: "GroupClientError",
            scope: "Group",
            description: message,
            full: message,
        });
        Object.setPrototypeOf(this, GroupClientError.prototype);
    }
}
