/*!
PrivMX Web Endpoint.
Copyright © 2024 Simplito sp. z o.o.

This file is part of the PrivMX Platform (https://privmx.dev).
This software is Licensed under the PrivMX Free License.

See the License for the specific language governing permissions and
limitations under the License.
*/

import { NativeError } from "../../native/NativeError.js";
import { CoreErrorCode, GroupErrorCode } from "../../native/NativeErrorCodes.js";

/** The constant name of a code, e.g. `GROUP_HISTORY_FORK`, or its hex value. */
export function errorName(code: number): string {
    for (const table of [GroupErrorCode, CoreErrorCode] as Record<string, number>[]) {
        const name = Object.keys(table).find((key) => table[key] === code);
        if (name) return name;
    }
    return `0x${(code >>> 0).toString(16)}`;
}

/**
 * A check of this layer that failed. It is a `NativeError`, and `code` is a
 * `GroupErrorCode`, as on the errors the core throws for its own checks, so one
 * `instanceof NativeError` and one `switch (e.code)` handle both. The message ends
 * with the code's name, e.g. "the Group was created by bob (GROUP_WRONG_CREATOR)".
 */
export class GroupClientError extends NativeError {
    constructor(code: number, message: string) {
        const full = `${message} (${errorName(code)})`;
        super({ code, name: "GroupClientError", scope: "Group", description: full, full });
        Object.setPrototypeOf(this, GroupClientError.prototype);
    }
}
