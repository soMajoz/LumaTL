export type ApiMigration = {
  id: string;
  file: string;
};

export const apiMigrations: readonly ApiMigration[] = [
  { id: "001_release_workflow", file: "migrations/001_release_workflow.sql" },
  { id: "002_auth_device_launch", file: "migrations/002_auth_device_launch.sql" },
  { id: "003_catalog_support_chat", file: "migrations/003_catalog_support_chat.sql" },
  { id: "004_dynamic_catalog_metadata", file: "migrations/004_dynamic_catalog_metadata.sql" },
  { id: "005_release_archive", file: "migrations/005_release_archive.sql" },
  { id: "006_staff_title_scopes", file: "migrations/006_staff_title_scopes.sql" },
  { id: "007_engine_adapters", file: "migrations/007_engine_adapters.sql" },
  { id: "008_installations_launch_journal", file: "migrations/008_installations_launch_journal.sql" },
  { id: "009_subscription_events", file: "migrations/009_subscription_events.sql" },
  { id: "010_notification_outbox", file: "migrations/010_notification_outbox.sql" },
  { id: "011_auth_revocation", file: "migrations/011_auth_revocation.sql" },
  { id: "012_rate_limit_windows", file: "migrations/012_rate_limit_windows.sql" },
  { id: "013_bug_report_resolution", file: "migrations/013_bug_report_resolution.sql" },
  { id: "014_provider_token_retention", file: "migrations/014_provider_token_retention.sql" },
  { id: "015_catalog_title_metadata", file: "migrations/015_catalog_title_metadata.sql" },
  { id: "016_auth_email_verification", file: "migrations/016_auth_email_verification.sql" },
  { id: "017_game_activity_aggregates", file: "migrations/017_game_activity_aggregates.sql" },
  { id: "018_bug_report_attachments", file: "migrations/018_bug_report_attachments.sql" },
  { id: "019_game_download_sources", file: "migrations/019_game_download_sources.sql" },
  { id: "020_support_ticket_workflow", file: "migrations/020_support_ticket_workflow.sql" },
  { id: "021_user_profile_avatar", file: "migrations/021_user_profile_avatar.sql" },
  { id: "022_game_artwork", file: "migrations/022_game_artwork.sql" },
];
