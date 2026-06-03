# Security report triage agent — design

Triage inbound security/bounty reports in an OpenComputer sandbox and email a
draft reply to the maintainer. Still deciding what to build — this just names the
moving parts and traces them along the time axis.

## Components

- **Ingress** — receives a report and fires one run. Scheduled mailbox poll *or*
  inbound-email webhook (undecided).
- **Platform (OpenComputer)** — on trigger, boots a sandbox from a snapshot,
  injects secrets, runs the agent, tears it down.
- **Snapshot** — prebuilt image: Node + Claude Agent SDK + target source pre-cloned.
- **Agent** — Claude Agent SDK program inside the sandbox: reads the report,
  inspects the code, classifies, drafts a reply.
- **Egress proxy** — substitutes sealed secret tokens on outbound HTTPS; each
  secret allowlisted to one host.
- **Outbound email** — sends the draft to the maintainer.

## Timeline (one report)

1. **report arrives** — ingress gets the email (poll picks it up / webhook
   receives it), normalizes to `{from, subject, body, message_id}`.
2. **trigger** — ingress POSTs the report as a Session to the platform and
   returns. No sandbox logic in ingress.
3. **boot** — platform starts a sandbox from the snapshot (source already
   cloned), writes the report as `input.json`, injects secrets as sealed tokens.
4. **triage** — agent reads `input.json`, greps/reads the source to check the
   claim, classifies (valid / dup / bogus / needs-info) with severity + confidence.
5. **draft** — agent writes a reply in the maintainer's voice.
6. **deliver** — agent emails the draft to the maintainer (recipient is fixed
   config, never from the report). Outbound goes through the egress proxy, so only
   the email + Anthropic hosts are reachable.
7. **teardown** — agent exits; platform destroys the sandbox. No state persists.

## Undecided

- Trigger: scheduled poll vs inbound webhook; which mailbox/provider.
- Source: pre-cloned-only vs pull-latest at run (adds GitHub egress).
- Email provider for sending.
- The triage prompt (drives quality).
- Whether to keep a verdict store for dedup.
