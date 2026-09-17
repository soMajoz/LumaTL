import { describe, expect, it } from "vitest";
import { parseProviderRequest, serializeProviderFrame } from "@lumatl/shared-types";

describe("provider protocol", () => {
  it("serializes newline-framed authenticated translation requests", () => {
    const frame = serializeProviderFrame({ protocol: 1, type: "translate", session_token: "session-1", request_id: "req-1", text: "Hello" });
    expect(parseProviderRequest(frame)).toEqual({ protocol: 1, type: "translate", session_token: "session-1", request_id: "req-1", text: "Hello" });
  });

  it("rejects malformed, unsupported, and unauthenticated frames", () => {
    expect(parseProviderRequest("not-json\n")).toBeNull();
    expect(parseProviderRequest(JSON.stringify({ protocol: 2, type: "health", session_token: "session" }) + "\n")).toBeNull();
    expect(parseProviderRequest(JSON.stringify({ protocol: 1, type: "health", session_token: "" }) + "\n")).toBeNull();
    expect(parseProviderRequest(JSON.stringify({ protocol: 1, type: "health", session_token: "session" }))).toBeNull();
  });

  it("rejects oversized frames, text, and request ids", () => {
    expect(parseProviderRequest(JSON.stringify({
      protocol: 1,
      type: "translate",
      session_token: "session",
      request_id: "request",
      text: "x".repeat(64 * 1024 + 1),
    }) + "\n")).toBeNull();
    expect(parseProviderRequest(JSON.stringify({
      protocol: 1,
      type: "translate",
      session_token: "session",
      request_id: "x".repeat(257),
      text: "ok",
    }) + "\n")).toBeNull();
    expect(parseProviderRequest(`${"x".repeat(1024 * 1024)}\n`)).toBeNull();
  });
});
