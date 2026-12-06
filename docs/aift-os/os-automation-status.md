# Local Federation Automation observation

This extends the existing Universal Desktop and Aetherion gateway without a
new network origin, listener, scheduler or application. The desktop never
contacts worker ports or the AIFT-OS owner API directly. A paired Aetherion
browser must explicitly select Check local automation. The existing broker
and CSP remain unchanged; the paired gateway separately requires the owner
to opt in to exactly one allowlisted desktop origin.

The gateway calls the AIFT-OS owner-authenticated status route and returns
only queue aggregates. The System Status app displays the last requested
observation with its timestamp. No job details, task controls, credentials,
model activation or proof of App identity are provided. No new persistence
or background polling. Revocation clears the observation from desktop state.

Requires AIFT-OS #196 and the Runtime gateway adapter. Until installed and
enabled, the UI reports disabled, unavailable or not paired; never ready.
This branch is stacked on #69 for review and must be reconciled with #70–75,
current website main and #83 before integration. Existing public routes,
CSP, license and production holds remain unchanged.
