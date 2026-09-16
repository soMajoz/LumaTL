import { describe, expect, it } from "vitest";
import { insertLaunchJournal, upsertInstallation, type InstallationRepositoryClient } from "../apps/api-server/src/db/installation-repository";

describe("installation and launch journal repository", () => {
  it("writes verified installation state and journal stages with parameters", async () => {
    const writes: Array<{ text: string; values: readonly unknown[] }> = [];
    const client: InstallationRepositoryClient = {
      async query(text, values = []) {
        writes.push({ text, values });
        return { rows: [] };
      },
    };
    const now = "2026-09-16T00:00:00.000Z";
    await upsertInstallation(client, {
      id: "installation-1",
      user_id: "user-1",
      device_id: "device-1",
      game_id: "game-aurora",
      path: "C:\\Games\\Aurora",
      executable_path: "C:\\Games\\Aurora\\Aurora.exe",
      detected_version: "3",
      fingerprint: "fp",
      status: "active",
      last_verified_at: now,
      created_at: now,
      updated_at: now,
    });
    await insertLaunchJournal(client, {
      id: "journal-1",
      launch_session_id: "launch-1",
      user_id: "user-1",
      stage: "game_started",
      details: { process_id: 42 },
      created_at: now,
    });
    expect(writes[0].text).toContain("game_installations");
    expect(writes[1].text).toContain("launch_journal");
    expect(writes[1].values).toContain(JSON.stringify({ process_id: 42 }));
  });
});
