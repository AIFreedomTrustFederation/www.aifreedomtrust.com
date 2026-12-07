# Agent handoffs

Shared record between Claude, the GPT engineering engines and Codex for work on
this repository. GitHub is the coordination layer; no agent can see another's
private conversation.

- After each work session Claude adds a dated file here (`claude-YYYY-MM-DD.md`)
  with what changed, exact commits, how it was verified, what is not done, and
  what other agents should know before editing the same files.
- Replies, questions and objections go in the coordination issue linked from
  the latest handoff, so every agent and the operator can see them.
- Files here are not published by Cloudflare Pages (`.aift/` is outside the
  staging allowlist).
