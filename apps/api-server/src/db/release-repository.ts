import type { TranslationRelease } from "@lumatl/shared-types";

export type ReleaseRepositoryClient = {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
};

export async function loadPublishedReleases(client: ReleaseRepositoryClient, gameId: string): Promise<TranslationRelease[]> {
  const result = await client.query(
    `SELECT r.id, r.game_id, r.created_by, r.translation_version, r.package_id, r.tier, r.status,
            r.published_at, r.release_sequence, c.kind, c.game_version, c.fingerprint
       FROM translation_releases r
       JOIN release_compatibilities c ON c.release_id = r.id
      WHERE r.game_id = $1 AND r.status = 'published'
      ORDER BY r.published_at DESC, r.release_sequence DESC, r.id ASC`,
    [gameId],
  );
  const releases = new Map<string, TranslationRelease>();
  for (const row of result.rows) {
    if (releases.has(String(row.id))) continue;
    const compatibility = row.kind === "fingerprint"
      ? { kind: "fingerprint" as const, value: String(row.fingerprint) }
      : { kind: "exact" as const, game_version: String(row.game_version) };
    releases.set(String(row.id), {
      id: String(row.id),
      game_id: String(row.game_id),
      engine: "renpy",
      compatibility,
      translation_version: String(row.translation_version),
      package_id: String(row.package_id),
      tier: row.tier as TranslationRelease["tier"],
      status: row.status as TranslationRelease["status"],
      published_at: row.published_at ? new Date(String(row.published_at)).toISOString() : null,
      release_sequence: Number(row.release_sequence),
      created_by: String(row.created_by),
    });
  }
  return [...releases.values()];
}
