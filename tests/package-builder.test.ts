import { describe, expect, it } from "vitest";
import { validateManifest } from "@lumatl/shared-types";

const base = {
  package_id: "p-1", game_id: "g-1", engine: "renpy" as const, language: "ru", package_version: "1.0.0", required_game_version: "1.0.0", tier: "vip" as const, install_strategy: "renpy_memory_provider" as const, files: [{ path: "translations/dialogue.json", sha256: "a", size: 1 }], payload: { algorithm: "aes-256-gcm" as const, nonce: "a", auth_tag: "b", ciphertext_sha256: "c", size: 1 }, signature: "sig"
};

describe("manifest validation", () => {
  it("accepts a signed Ren'Py manifest", () => expect(validateManifest(base)).toEqual([]));
  it("rejects unsafe paths and missing signature", () => {
    expect(validateManifest({ ...base, signature: "", files: [{ ...base.files[0], path: "../escape" }] })).toEqual(expect.arrayContaining(["signature is required", "invalid file path: ../escape"]));
  });
});
