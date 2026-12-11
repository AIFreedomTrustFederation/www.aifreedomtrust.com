# Federation Network V46 — repository integration

Status: technical documentation candidate only; does not modify or approve the V40 doctrine proposal, grant authority, deploy services, or establish operational acceptance. [Canonical V46 architecture (pinned)](https://github.com/AIFreedomTrustFederation/VPS/blob/d2a0b03fc21d631eb5a93170c9842f69fe441576/docs/federation-network-architecture.md); [ledger #82](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/issues/82). V45 and existing protected release holds apply.

## Existing evidence

The main tree contains portal documentation and federation verifier candidate tooling; FIAM recovery key PR #95 remains separate. No live network integration verified.

## Repository responsibility and next acceptance

Gateway and existing FIAM remain the public edge and human identity owner. Integrate authorized private peer services through scoped service identities, planned mail verification/recovery through the existing DEV/TEST relay candidate, pending FIAM integration and real delivery acceptance, no direct public exposure of residential nodes. Verify actual external delivery, tenant isolation, replay/revocation, failure and rollback; keep Cloudflare and DNS unchanged until separately authorized. Do not change public maturity labels.

Reuse existing services; enforce least privilege, signed grants, resource ceilings, privacy and independent exact-head acceptance. No new PR or production change authorized. Refresh existing PR checks/reviews at the new head. Rollback: revert this documentation-only commit through normal protected workflow.
