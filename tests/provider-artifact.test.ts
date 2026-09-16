import { describe, expect, it } from "vitest";
import { decryptPayload } from "../tools/package-builder/src/index";
import { createProviderArtifact, createTranslationArtifactRepository, seedDemoArtifacts } from "../apps/api-server/src/translation-artifacts";

describe("provider artifacts", () => {
  it("creates a fresh authenticated encryption grant for every launch", async () => {
    const repository = createTranslationArtifactRepository();
    await seedDemoArtifacts(repository);
    const first = await createProviderArtifact("aurora-p-v3-latest", repository);
    const second = await createProviderArtifact("aurora-p-v3-latest", repository);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first?.key_base64).not.toBe(second?.key_base64);

    const plaintext = decryptPayload(
      Buffer.from(first!.ciphertext_base64, "base64url"),
      first!.payload,
      Buffer.from(first!.key_base64, "base64url"),
    );
    expect(JSON.parse(plaintext.toString("utf8"))).toMatchObject({
      "Welcome to Aurora Letters": "Добро пожаловать в Aurora Letters",
    });
  });

  it("does not issue an artifact for a release without a registered payload", async () => {
    const repository = createTranslationArtifactRepository();
    expect(await createProviderArtifact("unknown-package", repository)).toBeNull();
  });
});
