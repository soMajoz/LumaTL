export type RecentLaunch = {
  game_id: string;
  title: string;
  version: string;
  launched_at: string;
};

const maxRecentLaunches = 8;
const recentLaunchKey = "lumatl.recent_launches";
const safeId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const safeVersion = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/;

export function readRecentLaunches(serialized: string | null): RecentLaunch[] {
  if (!serialized) return [];
  try {
    const value: unknown = JSON.parse(serialized);
    if (!Array.isArray(value)) return [];
    return value
      .filter(isRecentLaunch)
      .slice(0, maxRecentLaunches);
  } catch {
    return [];
  }
}

export function recordRecentLaunch(
  recent: readonly RecentLaunch[],
  launch: Omit<RecentLaunch, "launched_at">,
  launchedAt = new Date().toISOString(),
): RecentLaunch[] {
  if (!isSafeLaunch(launch) || !Number.isFinite(Date.parse(launchedAt))) return [...recent].slice(0, maxRecentLaunches);
  const next: RecentLaunch = { ...launch, launched_at: launchedAt };
  return [
    next,
    ...recent.filter((item) => item.game_id !== next.game_id || item.version !== next.version),
  ].slice(0, maxRecentLaunches);
}

export function persistRecentLaunches(storage: Pick<Storage, "getItem" | "setItem">, launch: Omit<RecentLaunch, "launched_at">, launchedAt?: string): RecentLaunch[] {
  const recent = recordRecentLaunch(readRecentLaunches(storage.getItem(recentLaunchKey)), launch, launchedAt);
  try {
    storage.setItem(recentLaunchKey, JSON.stringify(recent));
  } catch {
    // Launch history is a convenience; storage quota must not affect launching.
  }
  return recent;
}

export function isTierAvailable(accountTier: string, gameTier: string): boolean {
  const rank: Record<string, number> = { free: 0, vip: 1, premium: 2 };
  const account = rank[accountTier.toLowerCase()];
  const required = rank[gameTier.toLowerCase()];
  return account !== undefined && required !== undefined && account >= required;
}

function isSafeLaunch(value: { game_id: string; title: string; version: string }): boolean {
  return safeId.test(value.game_id)
    && typeof value.title === "string"
    && value.title.trim().length > 0
    && value.title.length <= 256
    && safeVersion.test(value.version);
}

function isRecentLaunch(value: unknown): value is RecentLaunch {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<RecentLaunch> & Record<string, unknown>;
  if (!isSafeLaunch({ game_id: item.game_id ?? "", title: item.title ?? "", version: item.version ?? "" })) return false;
  if (typeof item.launched_at !== "string" || !Number.isFinite(Date.parse(item.launched_at))) return false;
  return !("path" in item || "executable" in item || "executable_path" in item || "fingerprint" in item);
}
