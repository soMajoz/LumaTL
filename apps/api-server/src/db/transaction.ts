export type QueryResult = { rows: readonly Record<string, unknown>[] };

export type QueryRunner = {
  query(text: string, values?: readonly unknown[]): Promise<QueryResult>;
};

export type TransactionClient = QueryRunner & {
  connect?: () => Promise<QueryRunner & { release(): void }>;
};

export async function withTransaction<T>(
  client: TransactionClient,
  operation: (runner: QueryRunner) => Promise<T>,
): Promise<T> {
  const connection = client.connect ? await client.connect() : null;
  const runner = connection ?? client;
  await runner.query("BEGIN");
  try {
    const result = await operation(runner);
    await runner.query("COMMIT");
    return result;
  } catch (error) {
    await runner.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    connection?.release();
  }
}
