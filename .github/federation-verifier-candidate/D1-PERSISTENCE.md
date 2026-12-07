# D1 receipt persistence — review increment

This internal helper uses the existing verification_receipts table and D1 batch API to atomically insert-if-absent and read back a receipt. It changes no schema, live data, routes or bindings. The original archive manifest remains for the original candidate; new files are bound by Git history.

Only a trusted, independently authenticated verifier may construct its input after checking workload identity, exact run/attempt, authorized workflow, commit, conclusion, and any required artifact evidence. The evidence hash must bind those fields and policy version. The helper validates format but cannot establish evidence authenticity. Do not call it directly with submitted request fields or treat a metadata match as acceptance. The fixed outcome verified_success is reserved for such a verified record; legacy rows must not be promoted implicitly.

The durable outbox must persist the entire immutable payload (including id, verified_at and evidence_hash) before calling the helper, retain it on ambiguous failures, acknowledge only a persisted result, quarantine conflict, and apply bounded retries with fencing. A lost response is retried using exactly the same payload. Existing D1 row mismatches remain conflicts; never overwrite historical rows. D1 batch uses a database-local transaction, not a cross-resource transaction.

Seven cases executed with an injected in-memory D1 API double, not live D1. Run the included Node tests and actual Cloudflare integration tests before promotion. No D1 binding or Worker wiring is added in this increment. Remaining: reconcile transferred lease/outbox source, authenticate workload identities, validate artifact evidence, wire D1, test real recovery and concurrency, and deploy via approved GitHub workflow.

Reference: https://developers.cloudflare.com/d1/worker-api/d1-database/
