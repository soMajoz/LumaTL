import { describe, expect, it } from "vitest";
import { resolveApiBase } from "../apps/desktop-loader/src/api-config";

describe("desktop loader API base", () => {
  it("uses loopback staging by default in development", () => {
    expect(resolveApiBase(undefined, true)).toBe("http://localhost:4317");
  });

  it("keeps production API as the production fallback", () => {
    expect(resolveApiBase(undefined, false)).toBe("https://api.lumatl.ru");
  });

  it("honors an explicit configured endpoint", () => {
    expect(resolveApiBase("http://localhost:4317///", false)).toBe("http://localhost:4317");
  });
});
