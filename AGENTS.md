# demo-agent-triage

OpenComputer example: a **sandboxed Claude Code agent that triages inbound
security / bug-bounty reports and emails the maintainer a suggested reply**
(human-in-the-loop — it never replies to the reporter automatically).

It's the `demo-elasticity` pattern with email as the I/O: an untrusted external
message triggers a one-shot **Session**; the OpenComputer platform boots a
snapshot that has the source code pre-cloned, injects scoped secrets, runs the
agent, and destroys the sandbox. The agent reads the report, checks the claim
against the code, classifies it, drafts a reply, and emails it to the maintainer.

> **About AGENTS.md**: stable, high-level reference. Update it when the project
> *shape* changes, not for transient planning. Active design lives in
> `.agents-wip/`; this is currently a **design-stage** repo — see
> [`.agents-wip/design.md`](.agents-wip/design.md) for the full proposal,
> trigger options, security model, and open questions.

## Components

### `agent/` — triage agent (Claude Agent SDK)
Standalone Node.js program (`@anthropic-ai/claude-agent-sdk`). Reads
`/workspace/input.json`, triages the report against the pre-cloned source,
emits a structured verdict + a draft reply, and emails the **maintainer**.
The agent is a portable program; the sandbox is just compute.

### `ingress/` — trigger adapter (swappable)
Normalizes an inbound report into one `input` shape and fires a Session via the
platform API. Phase 1: scheduled Gmail poll. Phase 2: inbound email webhook
(Cloudflare Email Worker / Postmark). Does **no** sandbox lifecycle — one
authenticated HTTP call, exactly like `demo-elasticity/api`.

### `snapshot/build.ts` — snapshot builder
Builds the OC snapshot: Node + claude-agent-sdk + the target repo pre-cloned.

### `setup.ts` — one-time platform setup
Registers the `security-triage` agent and its secrets (`PUT /v1/agents/:id/secrets/:key`
with per-secret `allowed_hosts`).

## Design decisions

1. **Human-in-the-loop, always.** The agent drafts; a human sends. The only
   outbound email goes to the maintainer, and the recipient is config-controlled,
   never model-controlled.
2. **Session, not Instance.** Each report is one-shot, so an ephemeral Session
   fits — no idle sandboxes.
3. **Source pre-cloned in the snapshot.** Fast cold start and triage reads code
   with zero egress, so GitHub stays off the allowlist in the common case.
4. **Egress allowlist per secret.** Even a prompt-injected agent can only reach
   `api.anthropic.com` and the email provider; private IPs blocked (no SSRF).
5. **Trigger is an adapter.** The agent + platform call are identical regardless
   of how the report arrives; swapping poll→webhook touches only `ingress/`.

## Security posture

The report text is adversarial (a payout-seeker) and is assumed to contain
prompt-injection. Mitigations: throwaway sandbox + per-secret egress allowlist +
hardcoded recipient + report-as-untrusted-data in the prompt + draft-only output.
See `.agents-wip/design.md` §8.

## Hard rules

**NEVER force push.** `git push --force`, `-f`, and `--force-with-lease` are
forbidden on all branches. Make a new commit instead.

## Conventions

- **Happy paths only**: this is a demo. No fallbacks, no backwards-compat shims,
  no defensive error handling. Keep it simple and direct.

## Process

- **`.agents-wip/`** — design docs / plans in progress. Iterate here before building.
- **`.agents-done/`** — completed design docs, moved here after they ship.
- **`AGENTS.md`** (this file) — stable high-level reference.
