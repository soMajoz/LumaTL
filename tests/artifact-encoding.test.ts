import { describe, expect, it } from "vitest";
import { decodeBase64UrlStrict } from "../apps/api-server/src/translation-artifacts";

describe("artifact upload encoding limits", () => {
  it("accepts canonical base64url and rejects padding or invalid characters", () => {
    const encoded = Buffer.from("ciphertext").toString("base64url");
    expect(decodeBase64UrlStrict(encoded)).toEqual(Buffer.from("ciphertext"));
    expect(decodeBase64UrlStrict(`${encoded}=`)).toBeNull();
    expect(decodeBase64UrlStrict(`${encoded}!`)).toBeNull();
    expect(decodeBase64UrlStrict(42 as unknown as string)).toBeNull();
  });

  it("enforces the decoded byte limit", () => {
    const encoded = Buffer.from("123456").toString("base64url");
    expect(decodeBase64UrlStrict(encoded, 5)).toBeNull();
    expect(decodeBase64UrlStrict(encoded, 6)).toEqual(Buffer.from("123456"));
  });
});
