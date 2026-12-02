import { describe, expect, it } from "vitest";
import { closeLaunchSessionWithJournal, insertLaunchJournal, loadGameActivityStats, recordActiveLaunchEvent, upsertInstallation, type InstallationRepositoryClient } from "../apps/api-server/src/db/installation-repository";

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

  it("closes a launch session and writes terminal journal stages in one transaction", async () => {
    const writes: string[] = [];
    const client: InstallationRepositoryClient = {
      async query(text) {
        writes.push(text);
        if (text.includes("UPDATE launch_sessions")) return { rows: [{ id: "launch-1" }] };
        return { rows: [] };
      },
    };

    await expect(closeLaunchSessionWithJournal(
      client,
      "launch-1",
      "user-1",
      "failed",
      { source: "test" },
      "2026-09-17T00:00:00.000Z",
    )).resolves.toBe(true);

    expect(writes[0]).toBe("BEGIN");
    expect(writes.some((query) => query.includes("provider_token_hash = NULL"))).toBe(true);
    expect(writes.filter((query) => query.includes("launch_journal"))).toHaveLength(2);
    expect(writes.at(-1)).toBe("COMMIT");
  });

  it("serializes non-terminal launch events against session close", async () => {
    const writes: string[] = [];
    const client: InstallationRepositoryClient = {
      async query(text) {
        writes.push(text);
        if (text.includes("SELECT id") && text.includes("FOR UPDATE")) return { rows: [{ id: "launch-1" }] };
        return { rows: [] };
      },
    };

    await expect(recordActiveLaunchEvent(client, {
      id: "journal-heartbeat",
      launch_session_id: "launch-1",
      user_id: "user-1",
      stage: "heartbeat",
      details: {},
      created_at: "2026-09-17T00:00:00.000Z",
    })).resolves.toBe(true);

    expect(writes[0]).toBe("BEGIN");
    expect(writes[1]).toContain("FOR UPDATE");
    expect(writes[2]).toContain("INSERT INTO launch_journal");
    expect(writes[3]).toBe("COMMIT");
  });

  it("rolls the session close back if the terminal journal write fails", async () => {
    const writes: string[] = [];
    const client: InstallationRepositoryClient = {
      async query(text) {
        writes.push(text);
        if (text.includes("UPDATE launch_sessions")) return { rows: [{ id: "launch-1" }] };
        if (text.includes("INSERT INTO launch_journal")) throw new Error("journal unavailable");
        return { rows: [] };
      },
    };

    await expect(closeLaunchSessionWithJournal(
      client,
      "launch-1",
      "user-1",
      "game_exited",
      {},
      "2026-09-17T00:00:00.000Z",
    )).rejects.toThrow("journal unavailable");

    expect(writes).toContain("ROLLBACK");
    expect(writes).not.toContain("COMMIT");
  });

  it("maps privacy-safe per-game activity aggregates", async () => {
    const client: InstallationRepositoryClient = {
      async query() {
        return {
          rows: [{
            game_id: "game-aurora",
            unique_players: 3,
            total_opens: 7,
            playtime_seconds: 3661,
            user_opens: 2,
            user_playtime_seconds: 1800,
          }],
        };
      },
    };

    await expect(loadGameActivityStats(client, "game-aurora", "user-1")).resolves.toEqual({
      game_id: "game-aurora",
      unique_players: 3,
      total_opens: 7,
      playtime_seconds: 3661,
      user_opens: 2,
      user_playtime_seconds: 1800,
    });
  });
});
