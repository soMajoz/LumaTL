import { describe, expect, it } from "vitest";
import { readRecentLaunches, recordRecentLaunch, type RecentLaunch } from "../apps/desktop-loader/src/profile-data";

describe("desktop launcher profile data", () => {
  it("records a successfully launched exact game version without installation paths", () => {
    const recorded = recordRecentLaunch([], {
      game_id: "game-aurora",
      title: "Aurora Letters",
      version: "1.34.3",
    }, "2026-09-29T12:00:00.000Z");

    expect(recorded).toEqual([{
      game_id: "game-aurora",
      title: "Aurora Letters",
      version: "1.34.3",
      launched_at: "2026-09-29T12:00:00.000Z",
    }]);
    expect(JSON.stringify(recorded)).not.toContain("executable");
    expect(JSON.stringify(recorded)).not.toContain("path");
  });

  it("moves a repeated game/version launch to the front and caps stored history", () => {
    const existing: RecentLaunch[] = Array.from({ length: 8 }, (_, index) => ({
      game_id: `game-${index}`,
      title: `Game ${index}`,
      version: "1.0.0",
      launched_at: `2026-09-${String(20 - index).padStart(2, "0")}T12:00:00.000Z`,
    }));

    const updated = recordRecentLaunch(existing, {
      game_id: "game-3",
      title: "Game 3",
      version: "1.0.0",
    }, "2026-09-29T12:00:00.000Z");

    expect(updated).toHaveLength(8);
    expect(updated[0]).toMatchObject({ game_id: "game-3", launched_at: "2026-09-29T12:00:00.000Z" });
    expect(updated.filter((launch) => launch.game_id === "game-3" && launch.version === "1.0.0")).toHaveLength(1);
  });

  it("ignores malformed or unsafe persisted profile history", () => {
    expect(readRecentLaunches("not-json")).toEqual([]);
    expect(readRecentLaunches(JSON.stringify([
      { game_id: "../bad", title: "Bad", version: "1", launched_at: "2026-09-29T12:00:00Z" },
      { game_id: "game-ok", title: "Good", version: "2", launched_at: "2026-09-29T12:00:00.000Z" },
      { game_id: "game-no-path", title: "Bad path", version: "3", launched_at: "2026-09-29T12:00:00.000Z", path: "C:\\Games" },
    ]))).toEqual([{
      game_id: "game-ok",
      title: "Good",
      version: "2",
      launched_at: "2026-09-29T12:00:00.000Z",
    }]);
  });
});
