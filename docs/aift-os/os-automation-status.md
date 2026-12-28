# Mysterion Zenith: local Federation Automation observation

Mysterion Zenith — Federation Automation Studio is the intended application-facing name of the existing Federation automation worker. This document describes only the existing read-only desktop integration; it does not register an application, rename GitHub App 5861093, commission a worker, or introduce a second scheduler.

## Existing integration contract

The desktop uses the existing paired Aetherion gateway. The user explicitly selects Check local automation in Aetherion. System Status displays the last requested observation and its timestamp. No new network origin, listener, background polling, persistence or privileged control is introduced.

- Browser: GET `/aetherion/v1/os/automation` using the existing origin-bound paired session and broker grant.
- Gateway: GET `/v1/automation/status` on literal loopback using its separate status-only credential. Never use the OS owner token or expose worker ports.
- Protocol: `aift-os-automation/1`. The returned automation object must have `identity_verified: false`. Observed responses contain a boolean `paused` and nonnegative safe-integer counters for queued, retry, running, done and dead. Missing counters normalize to zero. Unknown counters, invalid types and unsupported protocol values are rejected.
- Non-observed backend states: not_configured, invalid_configuration, unavailable and invalid_response. The browser also distinguishes not_paired, disabled_or_unsupported and origin_not_allowed where observable. Network and CORS failures may be indistinguishable.
- Browser revocation clears the observation; late responses must not restore it after revocation. Queue counts are observations, not engineering completion receipts, authorization or proof of App identity.

The gateway requires owner configuration of the existing status adapter and one exact allowed desktop origin. See the pinned [Runtime gateway contract](https://github.com/AIFreedomTrustFederation/AIFT-Runtime/blob/cea0af40f134e477ec179d20b7bff8faf3df9ac8/docs/os-desktop-automation-status.md) and [AIFT-OS integration](https://github.com/AIFreedomTrustFederation/AIFT-OS/blob/8264b435560579c85a1b84f34d8614ee93270211/docs/OS-AUTOMATION-APP-INTEGRATION.md). Do not restart or configure a live service just to enable observation.

## Studio AI capability boundary

Supported here: explicit aggregate status observation using the existing Aetherion pairing and status view. All other proposed Zenith surfaces (agent registry, workflow editor, job details and controls, repository inventory, node scheduling, authority, skills, evidence and recovery) have no verified browser contract in this integration. Treat these as unavailable; do not invent endpoints or enable execution controls. Use clearly labelled fixtures only for offline UI development.

Source references: [gateway normalization](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/blob/d4d3964a4139dbb8f8e38c759363bdb79d811c0c/os/js/gateway.mjs), [Aetherion pairing UI](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/blob/d4d3964a4139dbb8f8e38c759363bdb79d811c0c/os/js/apps/aetherion.mjs), [System Status](https://github.com/AIFreedomTrustFederation/www.aifreedomtrust.com/blob/d4d3964a4139dbb8f8e38c759363bdb79d811c0c/os/js/apps/status.mjs). Follow [adding an application](adding-an-app.md) before registering a new desktop view. Preserve the existing design system, permissions broker, CSP and app registry generation.

The branding candidate is [AIFT-OS PR #283](https://github.com/AIFreedomTrustFederation/AIFT-OS/pull/283), not a deployed backend. Actual paired-device acceptance and independent review are still required.
