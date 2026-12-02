import { describe, expect, it } from "vitest";
import {
  authorizeReleaseAction,
  canDecideApprovalRequest,
  type ReleaseApprovalRequest,
  type TranslationRelease,
} from "@lumatl/shared-types";
import { isVersionAtLeast, negotiateAdapterCompatibility } from "../apps/api-server/src/adapters";

const draftRelease: TranslationRelease = {
  id: "release-draft",
  game_id: "game-aurora",
  engine: "renpy",
  compatibility: { kind: "exact", game_version: "3" },
  translation_version: "1.0.0",
  package_id: "package-draft",
  tier: "vip",
  status: "draft",
  published_at: null,
  release_sequence: 1,
  created_by: "publisher-1",
};

const pendingRelease = { ...draftRelease, status: "pending_review" as const };
const approvedRelease = { ...draftRelease, status: "approved" as const };
const publishedRelease = { ...draftRelease, status: "published" as const };

describe("release approval policy", () => {
  it("compares dotted launcher versions numerically", () => {
    expect(isVersionAtLeast("0.1.0", "0.1.0")).toBe(true);
    expect(isVersionAtLeast("0.1.10", "0.1.2")).toBe(true);
    expect(isVersionAtLeast("0.0.9", "0.1.0")).toBe(false);
  });

  it("requires adapter metadata in production negotiation", () => {
    const adapter = {
      adapter_id: "renpy-memory-provider",
      engine: "renpy" as const,
      adapter_version: "1.0.0",
      min_launcher_version: "0.1.0",
      provider_protocol: 1,
      launch_strategy: "renpy_bootstrap_named_pipe" as const,
      signed_release_sha256: "a".repeat(64),
      status: "active" as const,
    };
    expect(negotiateAdapterCompatibility({ adapter, requireMetadata: true })).toEqual({ ok: false, error: "adapter_metadata_required" });
    expect(negotiateAdapterCompatibility({
      adapter,
      launcher_version: "0.1.0",
      adapter_id: adapter.adapter_id,
      adapter_version: adapter.adapter_version,
      adapter_release_sha256: adapter.signed_release_sha256,
      provider_protocol: adapter.provider_protocol,
      requireMetadata: true,
    })).toEqual({ ok: true, launcher_version: "0.1.0" });
    expect(negotiateAdapterCompatibility({
      adapter,
      launcher_version: "0.1.0",
      adapter_id: adapter.adapter_id,
      adapter_version: adapter.adapter_version,
      adapter_release_sha256: "b".repeat(64),
      provider_protocol: adapter.provider_protocol,
      requireMetadata: true,
    })).toEqual({ ok: false, error: "adapter_release_mismatch" });
    expect(negotiateAdapterCompatibility({
      adapter,
      launcher_version: "0.1.0",
      adapter_id: adapter.adapter_id,
      adapter_version: adapter.adapter_version,
      adapter_release_sha256: adapter.signed_release_sha256,
      provider_protocol: 2,
      requireMetadata: true,
    })).toEqual({ ok: false, error: "provider_protocol_mismatch" });
  });

  it("keeps the previous bootstrap release compatible during launcher rollout", () => {
    const previousDigest = "e".repeat(64);
    const originalDigest = process.env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256;
    process.env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256 = previousDigest;
    try {
      const adapter = {
        adapter_id: "renpy-memory-provider",
        engine: "renpy" as const,
        adapter_version: "1.0.0",
        min_launcher_version: "0.1.0",
        provider_protocol: 1,
        launch_strategy: "renpy_bootstrap_named_pipe" as const,
        signed_release_sha256: "b".repeat(64),
        status: "active" as const,
      };
      expect(negotiateAdapterCompatibility({
        adapter,
        launcher_version: "0.1.10",
        adapter_id: adapter.adapter_id,
        adapter_version: adapter.adapter_version,
        adapter_release_sha256: previousDigest,
        provider_protocol: adapter.provider_protocol,
        requireMetadata: true,
      })).toEqual({ ok: true, launcher_version: "0.1.10" });
    } finally {
      if (originalDigest === undefined) delete process.env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256;
      else process.env.LUMATL_RENPY_ADAPTER_PREVIOUS_RELEASE_SHA256 = originalDigest;
    }
  });
  it("allows an assigned publisher to submit a draft for review", () => {
    expect(authorizeReleaseAction({
      action: "submit_for_review",
      release: draftRelease,
      actor: { user_id: "publisher-1", roles: ["publisher"], assigned_game_ids: ["game-aurora"] },
    })).toEqual({ ok: true, next_status: "pending_review" });
  });

  it("rejects an unassigned publisher", () => {
    expect(authorizeReleaseAction({
      action: "submit_for_review",
      release: draftRelease,
      actor: { user_id: "publisher-2", roles: ["publisher"], assigned_game_ids: [] },
    })).toEqual({ ok: false, code: "title_scope_denied" });
  });

  it("does not treat a translator-only scope as publisher authority", () => {
    expect(authorizeReleaseAction({
      action: "submit_for_review",
      release: draftRelease,
      actor: {
        user_id: "partner-1",
        roles: ["publisher"],
        assigned_game_ids: ["game-aurora"],
        title_scopes: [{ game_id: "game-aurora", role: "translator" }],
      },
    })).toEqual({ ok: false, code: "title_scope_denied" });
  });

  it("does not let a publisher publish or withdraw directly", () => {
    const actor = { user_id: "publisher-1", roles: ["publisher"] as const, assigned_game_ids: ["game-aurora"] };
    expect(authorizeReleaseAction({ action: "publish", release: approvedRelease, actor })).toEqual({
      ok: true,
      requires_approval: true,
      request_kind: "publish",
    });
    expect(authorizeReleaseAction({ action: "withdraw", release: publishedRelease, actor })).toEqual({
      ok: true,
      requires_approval: true,
      request_kind: "withdraw",
    });
  });

  it("allows an admin to approve and publish but not a moderator", () => {
    expect(authorizeReleaseAction({
      action: "approve",
      release: pendingRelease,
      actor: { user_id: "admin-1", roles: ["admin"], assigned_game_ids: [] },
    })).toEqual({ ok: true, next_status: "approved" });

    expect(authorizeReleaseAction({
      action: "publish",
      release: approvedRelease,
      actor: { user_id: "moderator-1", roles: ["moderator"], assigned_game_ids: [] },
    })).toEqual({ ok: false, code: "approval_role_required" });
  });

  it("prevents an approval requester from approving their own request", () => {
    const request: ReleaseApprovalRequest = {
      id: "request-1",
      release_id: "release-1",
      game_id: "game-aurora",
      kind: "publish",
      requested_by: "publisher-1",
      status: "pending",
    };

    expect(canDecideApprovalRequest(
      { user_id: "publisher-1", roles: ["admin"], assigned_game_ids: [] },
      request,
    )).toBe(false);
  });
});
