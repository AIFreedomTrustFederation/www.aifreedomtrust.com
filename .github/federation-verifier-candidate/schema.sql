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
