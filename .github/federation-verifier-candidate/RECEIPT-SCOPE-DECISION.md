# Receipt scope separation and policy rotation decision

## Implemented in this increment

New metadata and full-acceptance receipt scopes use separate additive D1 tables. The existing verification_receipts table is retained, read-only from this helper, for historical compatibility. Identical legacy same-scope retries acknowledge the original row; conflicting evidence or unknown legacy outcomes are rejected. A legacy metadata receipt may coexist with a separately verified acceptance receipt. Cross-scope execution identity (repository, commit, run ID) must match, and same-scope evidence remains immutable. Execution IDs already encode repository, run and attempt for OIDC admissions. No full acceptance issuer, artifact/job verifier, or change to OIDC admission is introduced.

Use the additive schema-scoped-receipts-v1.sql migration only through an approved GitHub operation after checking the actual existing D1 schema and recovery plan. It creates two tables, never drops, rewrites or copies legacy records. Apply and verify both schema definitions before enabling the new Worker. Missing tables fail closed, and previously staged outbox payloads retry unchanged. Verify real D1 transaction and concurrency behavior before operational acceptance; local tests use actual SQLite with a D1 API adapter. No live schema mutation or deployment is claimed.

## Policy rotation design (not implemented)

Keep exact commit authorization. Do not accept arbitrary main SHAs or trust JWT claims alone. Implement a bounded, explicitly approved versioned policy registry with distinct admission-active and drain-only policy states. On admission bind the canonical immutable policy digest and snapshot to the authenticated execution. Later dispatch and outbox retries resolve the originally admitted policy by digest, revalidate evidence and check explicit revocation. Revocation must override retries, and a removed or unrecognized policy must fail closed. Do not infer an old policy for historical admissions lacking a snapshot. Support explicit operator review for those records and bounded retention for draining policies. New main revisions enter only after GitHub-hosted verification and authorized policy publication; no automatic authorization from a branch name or current SHA alone.

Until that design is implemented, the current single pinned policy requires controlled admission pause, drain/reconcile and recorded policy change. An empty queue alone is not sufficient if new admissions can arrive concurrently. Do not claim continuity across policy rotation.
