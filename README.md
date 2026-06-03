# demo-agent-triage

A sandboxed Claude Code agent that **triages inbound security / bug-bounty
reports** and emails you a suggested reply. It runs on
[OpenComputer](https://github.com/diggerhq/opencomputer): each report spins up a
throwaway sandbox that already has your source code, checks the claim against the
code, classifies it, and drafts a response — which it emails to **you**, not the
reporter. You review and send.

> **Status: design stage.** Nothing is built yet. The full proposal lives in
> [`.agents-wip/design.md`](.agents-wip/design.md). This README describes the
> intended shape.

## Why

Bounty programs get flooded with confident, AI-generated, bogus reports. Claude
Code with source access already triages these well by hand — this packages that
into an automated, isolated, human-in-the-loop loop.

## How it will work

```
report email ──▶ ingress adapter ──▶ POST /v1/agents/security-triage/sessions
                                          │
                                          ▼
                 OpenComputer boots a snapshot (repo pre-cloned), injects
                 scoped secrets, runs the agent, destroys the sandbox
                                          │
                                          ▼
                 agent triages against the code → drafts a reply →
                 emails it to the maintainer (never the reporter)
```

## Planned setup (once built)

```bash
# 1. Build the snapshot (Node + claude-agent-sdk + your repo pre-cloned)
npm run build:snapshot

# 2. Register the agent + secrets with the platform (one-time)
npm run setup            # PUTs ANTHROPIC_API_KEY, email key — each host-allowlisted

# 3. Run the ingress adapter (Phase 1: scheduled Gmail poll)
npm run ingress
```

## Security

The report is untrusted, adversarial input. The agent runs in an isolated sandbox
with a **per-secret egress allowlist** (it can only reach the Anthropic + email
APIs), the email recipient is **hardcoded to the maintainer** (not chosen by the
model), and it **only drafts** — a human always sends the final reply. See
[`.agents-wip/design.md`](.agents-wip/design.md) §8.
