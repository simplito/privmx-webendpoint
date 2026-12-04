import type { EndpointError } from "../../Types.js";

/** The `error` struct the core returns in place of the old `statusCode`, for a given code. */
export function endpointError(code: number): EndpointError {
    const what = `test error 0x${(code >>> 0).toString(16)}`;
    return {
        name: "TestException",
        scope: "Group",
        code,
        message: what,
        description: "",
        what,
    };
}
