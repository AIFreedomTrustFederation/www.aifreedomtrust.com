-- Additive D1 migration. Never update or delete verification_receipts.
-- The existing table remains an immutable legacy compatibility source.
CREATE TABLE IF NOT EXISTS verified_run_metadata_receipts (
  id TEXT NOT NULL UNIQUE,
  execution_id TEXT PRIMARY KEY NOT NULL,
  repository TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  workflow_run_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome = 'verified_run_metadata'),
  verified_at TEXT NOT NULL,
  evidence_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS verified_acceptance_receipts (
  id TEXT NOT NULL UNIQUE,
  execution_id TEXT PRIMARY KEY NOT NULL,
  repository TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  workflow_run_id TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome = 'verified_success'),
  verified_at TEXT NOT NULL,
  evidence_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
