import { describe, expect, it } from "vitest";
import { canAccessPackage } from "@lumatl/shared-types";

describe("subscription access", () => {
  it("allows equal and lower tiers only", () => {
    expect(canAccessPackage("free", "free")).toBe(true);
    expect(canAccessPackage("free", "vip")).toBe(false);
    expect(canAccessPackage("vip", "free")).toBe(true);
    expect(canAccessPackage("vip", "premium")).toBe(false);
    expect(canAccessPackage("premium", "premium")).toBe(true);
  });
});
