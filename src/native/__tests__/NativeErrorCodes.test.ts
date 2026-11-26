import { describe, expect, it } from "vitest";
import { NativeError } from "../NativeError.js";
import { GroupErrorCode } from "../NativeErrorCodes.js";

describe("NativeErrorCodes", () => {
    it("GROUP_RULES_UNSUPPORTED is the code the Bridge's 0x622B arrives with: Server scope, as an unsigned 32-bit number", () => {
        // The core sends (int64_t)getCode(): (0xF000 << 16) | 0x622B, never negative.
        const e = new NativeError({
            code: 0xf000622b,
            name: "GroupRulesUnsupportedException",
            scope: "Server",
            description: "",
            full: "Group predates group rules and must be recreated",
        });
        expect(e.code).toBe(GroupErrorCode.GROUP_RULES_UNSUPPORTED);
        expect(e.code & 0xffff).toBe(0x622b);
    });
});
