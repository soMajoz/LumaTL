import { describe, expect, it } from "vitest";
import { getUserLoginState, getUserLoginStateLabel } from "../apps/admin-panel/lib/user-access";

describe("admin user sign-in status", () => {
  it("separates suspended, unverified and usable accounts", () => {
    expect(getUserLoginState(false, true)).toBe("suspended");
    expect(getUserLoginState(true, false)).toBe("pending_verification");
    expect(getUserLoginState(true, true)).toBe("allowed");
    expect(getUserLoginStateLabel("pending_verification")).toBe("ожидает подтверждения");
  });
});
