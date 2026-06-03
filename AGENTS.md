# demo-agent-triage

OpenComputer example: triage inbound security/bounty reports in a sandbox, email
a draft reply to the maintainer. Design: `.agents/work/design.md`.

## Dev rules

- **Never force push** (`--force`, `-f`, `--force-with-lease`) on any branch —
  make a new commit instead.
- **Happy paths only** — this is a demo. No fallbacks, compat shims, or defensive
  error handling.
- Design docs live in `.agents/work/`; move to `.agents/done/` once shipped.
  Keep `AGENTS.md` a short stable reference.
