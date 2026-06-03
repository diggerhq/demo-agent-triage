# Security report triage agent — design

The smallest thing that satisfies **email in → triage → email out**, built to show
how little it takes to do this on OpenComputer. Ship this, then iterate.

## v1 scope (smallest useful)

- **In:** poll an IMAP inbox for unread mail (Gmail app password). Chosen because
  it's the least moving parts — no domain, MX records, public endpoint, or OAuth,
  and dedup is free via the unread flag. "Forwarding" is covered for free: a
  forwarded report just lands in the polled inbox.
- **Trigger:** a tiny local poller fires one OpenComputer Session per unread email,
  marks it read, and returns. Fire-and-forget — no waiting, no result handling.
- **Triage:** the platform boots a snapshot (target source pre-cloned + Claude
  Agent SDK), runs the agent, destroys the sandbox.
- **Out:** the agent emails the draft to the maintainer via an HTTPS email API
  (Resend). It must be HTTPS, not SMTP — the sandbox egress proxy only passes
  HTTPS.

Out of scope for v1 (later): dedup beyond the unread flag, threading/follow-ups,
any persistence or verdict store, a review UI, the feedback loop, multi-repo.

## Components

- **Poller** (`poll.ts`, runs on your machine) — the only glue. IMAP fetch unread
  → `POST /v1/agents/security-triage/sessions {input}` → mark read.
- **Platform (OpenComputer)** — boots the snapshot, writes `input` to a file at
  `$AGENT_INPUT_PATH`, injects secrets as sealed tokens, runs the entrypoint,
  destroys the sandbox on exit.
- **Snapshot** (`snapshot/build.ts`) — Node + `@anthropic-ai/claude-agent-sdk` +
  the agent code + the target repo pre-cloned.
- **Agent** (`agent/`, runs in the sandbox) — reads `$AGENT_INPUT_PATH`, runs
  `claude-agent-sdk query()` with `prompt.md` (the triage policy) and Bash/Read/Grep
  tools over the pre-cloned source, then sends the draft via Resend.
- **Setup** (`setup.ts`) — one-time: register the agent + secrets, each secret
  egress-allowlisted to one host (`ANTHROPIC_API_KEY`→api.anthropic.com,
  `RESEND_API_KEY`→api.resend.com).

## Timeline (one report)

1. A report sits unread in the inbox (arrived directly or forwarded there).
2. Poller (run once, or on a cron / `watch` loop) fetches unread, normalizes to
   `{from, subject, body, message_id}`.
3. Poller POSTs it as a Session, marks the email read, returns.
4. Platform boots the snapshot, writes `input.json`, injects sealed secrets.
5. Agent reads the input, greps/reads the pre-cloned source to check the claim,
   classifies (valid / duplicate / bogus / needs-info) with severity + confidence.
6. Agent drafts a reply and POSTs it to Resend → it lands in the maintainer's inbox.
   The recipient is fixed config (`MAINTAINER_EMAIL`), never taken from the report.
7. Agent exits; platform destroys the sandbox. Nothing persists.

## Demo / test

No deployment needed — the poller runs on your machine; OpenComputer runs the
agent in the cloud.

**Prereqs:** a Gmail account with an app password (IMAP), an Anthropic key, a
Resend key (free; send from `onboarding@resend.dev` to your own address — no
domain needed), and an OpenComputer API key. Put them in a `.env`:
```
IMAP_USER=             IMAP_APP_PASSWORD=        # inbox poll (poller, local)
OPENCOMPUTER_API_KEY=                            # platform (poller, local)
MAINTAINER_EMAIL=                                # where drafts go (agent config)
ANTHROPIC_API_KEY=     RESEND_API_KEY=           # agent secrets (host-allowlisted)
```

**One-time:**
```bash
npm run build:snapshot   # build the OC snapshot: SDK + agent + clone target repo
npm run setup            # register the agent + secrets with the platform
```

**Fastest inner loop (no platform, no email — for iterating on prompt.md):**
```bash
npm run triage:local -- ./samples/report.txt
# runs the agent against a local sample report + local source, prints the draft
```
This works because the agent falls back to CLI args / stdin when `$AGENT_INPUT_PATH`
is unset (same pattern as demo-elasticity).

**Full path (the actual demo):**
```bash
# 1. email yourself a fake security report (to the polled inbox)
# 2. run the poller once:
npm run poll
# 3. within ~a minute, the triage draft email arrives in MAINTAINER_EMAIL
```
For a "live" demo, run `npm run poll:watch` (poll loop) or put `poll` on a cron.

## Decisions captured here

- Inbox poll over inbound webhook → fewest moving parts.
- Resend (HTTPS) for outbound → sandbox egress is HTTPS-only.
- Fire-and-forget Session → poller never waits on or retrieves the result; the
  agent owns the whole job, which is the OpenComputer story we want to show.
