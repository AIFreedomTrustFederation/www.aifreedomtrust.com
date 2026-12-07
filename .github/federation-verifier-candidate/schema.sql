-- D1 canonical verification receipt registry
-- Database: aift-verification-receipts
-- ID: 0812b1ae-1b1e-49c2-beae-ce01c37dccb7

CREATE TABLE IF NOT EXISTS verification_receipts (
  id TEXT PRIMARY KEY,
  execution_id TEXT NOT NULL UNIQUE,
  repository TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  workflow_run_id TEXT,
  outcome TEXT NOT NULL,
  verified_at TEXT NOT NULL,
  evidence_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_exec ON verification_receipts(execution_id);
CREATE INDEX IF NOT EXISTS idx_commit ON verification_receipts(commit_sha);

-- Durable Object SQLite schema (created at runtime by VerifierReceipt constructor)
-- CREATE TABLE IF NOT EXISTS receipts (
--   id TEXT PRIMARY KEY,
--   execution_id TEXT NOT NULL UNIQUE,
--   repository TEXT NOT NULL,
--   commit_sha TEXT NOT NULL,
--   workflow_run_id TEXT,
--   job_id TEXT,
--   environment TEXT,
--   started_at TEXT,
--   completed_at TEXT,
--   outcome TEXT NOT NULL,
--   artifact_checksum TEXT,
--   attestation_ref TEXT,
--   verification_outcome TEXT,
--   publication_status TEXT,
--   deployment_status TEXT,
--   acceptance_status TEXT,
--   checkpoint TEXT,
--   created_at TEXT NOT NULL DEFAULT (datetime('now')),
--   updated_at TEXT NOT NULL DEFAULT (datetime('now'))
-- );

-- Additive scoped receipt tables (also available as a standalone migration)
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
