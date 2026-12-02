import { describe, expect, it } from "vitest";
import { isExpiredSessionError } from "../apps/desktop-loader/src/session-errors";

describe("desktop launcher session error handling", () => {
  it("recognizes an expired or missing session that should return to sign-in", () => {
    expect(isExpiredSessionError(new Error("authentication_required"))).toBe(true);
    expect(isExpiredSessionError(new Error("API 401"))).toBe(true);
  });

  it("keeps a signed-in account when profile requests fail for non-auth reasons", () => {
    expect(isExpiredSessionError(new Error("Failed to fetch"))).toBe(false);
    expect(isExpiredSessionError(new Error("API 503"))).toBe(false);
    expect(isExpiredSessionError(new Error("database_unavailable"))).toBe(false);
  });
});
