export type ApiMigration = {
  id: string;
  file: string;
};

export const apiMigrations: readonly ApiMigration[] = [
  { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
  { id: "002_auth_device_launch", file: "migrations/002_auth_device_launch.sql" },
];
