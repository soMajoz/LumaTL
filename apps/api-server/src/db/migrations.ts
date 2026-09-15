export type ApiMigration = {
  id: string;
  file: string;
};

export const apiMigrations: readonly ApiMigration[] = [
  { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
];
