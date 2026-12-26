BEGIN;
CREATE TABLE IF NOT EXISTS move_snapshots(id TEXT PRIMARY KEY,root TEXT,source TEXT,destination TEXT,digest TEXT);
PRAGMA user_version=3;
COMMIT;
