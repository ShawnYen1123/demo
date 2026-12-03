window.ArcadeMigration = (() => {
const MIGRATION_METADATA_KEY = "atl_migration_meta_v1";

function getMigrationMetadata() {
  try {
    const raw = localStorage.getItem(MIGRATION_METADATA_KEY);
    return raw ? JSON.parse(raw) : { schemaVersion: 1, migrations: {} };
  } catch (_) {
    return { schemaVersion: 1, migrations: {} };
  }
}

function markMigrationComplete(migrationId) {
  const metadata = getMigrationMetadata();
  metadata.migrations[migrationId] = {
    completedAt: new Date().toISOString()
  };

  try {
    localStorage.setItem(MIGRATION_METADATA_KEY, JSON.stringify(metadata));
  } catch (_) {}
}
return { MIGRATION_METADATA_KEY, getMigrationMetadata, markMigrationComplete };
})();
