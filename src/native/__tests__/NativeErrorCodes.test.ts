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

    it("the other Bridge group errors sit in the same Server scope", () => {
        expect(GroupErrorCode.SPACE_ROTATION_RATE_LIMIT).toBe(0xf000 * 0x10000 + 0x622c);
        expect(GroupErrorCode.GROUP_BATCH_SIZE_EXCEEDED).toBe(0xf000 * 0x10000 + 0x622d);
        expect(GroupErrorCode.SPACE_ROTATION_RATE_LIMIT & 0xffff).toBe(0x622c);
        const bridge: Array<[keyof typeof GroupErrorCode, number]> = [
            ["DUPLICATE_RESOURCE_ID", 0x6138],
            ["GROUP_DOES_NOT_EXIST", 0x6219],
            ["GROUP_IN_USE", 0x621a],
            ["GROUP_VERSION_MISMATCH", 0x621b],
            ["GROUP_ROTATION_RATE_LIMIT", 0x621d],
            ["GROUP_MEMBER_LIMIT_EXCEEDED", 0x6221],
            ["GROUP_META_KEY_MISMATCH", 0x6222],
            ["GROUP_ROSTER_VERSION_MISMATCH", 0x6224],
            ["GROUP_LAST_MANAGER", 0x6225],
            ["SPACE_DOES_NOT_EXIST", 0x6226],
            ["SPACE_VERSION_MISMATCH", 0x6227],
            ["SPACE_KEYS_INVALID", 0x6228],
            ["SPACE_LAST_MANAGER", 0x6229],
            ["SPACE_STATEMENT_INVALID", 0x622a],
        ];
        for (const [name, code] of bridge)
            expect(GroupErrorCode[name]).toBe(0xf000 * 0x10000 + code);
    });

    it("one extract error per Space event, and the retired 0xd0024 is not reused", () => {
        expect(GroupErrorCode.CANNOT_EXTRACT_SPACE_CREATED_EVENT).toBe(0xd0025);
        expect(GroupErrorCode.CANNOT_EXTRACT_SPACE_UPDATED_EVENT).toBe(0xd0026);
        expect(GroupErrorCode.CANNOT_EXTRACT_SPACE_DELETED_EVENT).toBe(0xd0027);
        expect(Object.values(GroupErrorCode)).not.toContain(0xd0024);
    });

    it("a NativeError's message has no trailing newline from the core", () => {
        const e = new NativeError({
            code: 1,
            name: "X",
            scope: "Core",
            description: "went wrong\n",
            full: "full\n",
        });
        expect(e.message).toBe("went wrong");
    });
});
