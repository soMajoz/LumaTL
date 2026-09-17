export type AuditRepositoryClient = {
  query(text: string, values?: readonly unknown[]): Promise<{ rows: readonly Record<string, unknown>[] }>;
};

export type AuditEventInput = {
  id: string;
  actor_id?: string | null;
  event_type: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown>;
};

export async function insertAuditEvent(client: AuditRepositoryClient, event: AuditEventInput): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (id, actor_id, event_type, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [event.id, event.actor_id ?? null, event.event_type, event.target_type, event.target_id, JSON.stringify(event.details)],
  );
}

export async function insertAuditEventIfAbsent(client: AuditRepositoryClient, event: AuditEventInput): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (id, actor_id, event_type, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [event.id, event.actor_id ?? null, event.event_type, event.target_type, event.target_id, JSON.stringify(event.details)],
  );
}
