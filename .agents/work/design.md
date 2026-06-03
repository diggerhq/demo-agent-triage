# Security report triage agent — design

The smallest, most elegant thing that does **email in → triage → email out** on
OpenComputer. One small Cloudflare Worker + a prompt. **No agent code, no snapshot.**

## Shape

- **Install — self-serve OAuth.** Users visit `/connect` (the shareable link); the
  Worker runs the Google OAuth web flow and stores each user's Gmail refresh token
  in **KV** (keyed by email). No CLI, no per-user setup.
- **Trigger — Cloudflare Worker on a cron, multi-tenant.** A `scheduled()` handler
  sweeps every connected mailbox.
- **Filtering — Gmail labels, not code.** A user-configured Gmail filter labels
  bounty mail (e.g. `triage`); the Worker reads only that label via the Gmail REST
  API. Rule logic lives in Gmail, not the repo.
- **Recipient — server-side per run.** Each dispatch stores a `run:<id> → recipient`
  mapping in KV; the agent carries only the opaque run id (env) and posts it back in
  an `X-Run-Id` header. The Worker resolves the recipient — the model never names it.
  For connected users the recipient is their own address; for `POST /test` it's
  `MAINTAINER_EMAIL`.
- **Run — `sandbox.agent.start({ prompt })`, zero owned agent code.** The platform
  runs the Claude Agent SDK in the sandbox (`base` template, no snapshot build); we
  pass a system prompt + the report.
- **Source — the agent clones `TARGET_REPO` at run time** (config, never the model's
  choice). For this example it's the public `diggerhq/demo-agent-triage` repo.
- **Output — the agent calls back, the Worker sends.** The agent does NOT email and
  does NOT pick the recipient. It POSTs findings to the Worker's `/report` (authed
  with a shared `TRIAGE_TOKEN` passed in as a sandbox env). The **Worker** sends the
  email via Resend to a fixed `MAINTAINER_EMAIL`. Recipient/sender are server-side.
- **Secrets/egress.** OC secret store holds only `ANTHROPIC_API_KEY` (the in-box
  Claude), egress-allowlisted to `api.anthropic.com`, `github.com`/`codeload.github.com`
  (clone), and the Worker host (callback). `RESEND_API_KEY` + recipient live on the
  **Worker**, never in the sandbox.

## Timeline (one report)

1. Bounty mail arrives; the user's Gmail filter labels it `triage`.
2. Cron fires the Worker; it lists `label:triage is:unread`, reads each body.
3. Worker creates an OC sandbox (passing `TRIAGE_TOKEN` as env) and `agent.start()`s
   with the prompt; marks the mail read.
4. Platform runs Claude in the sandbox: clone `TARGET_REPO`, grep/read, classify
   (valid / duplicate / bogus / needs-info) with severity + confidence + evidence.
5. Agent writes `/tmp/findings.json` and POSTs it to `CALLBACK_URL/report` with the
   token, then stops.
6. Worker verifies the token and sends the email (from `RESEND_FROM`, to
   `MAINTAINER_EMAIL`) via Resend. Sandbox hibernates when idle.

## Repo layout

`index.ts` is the OpenComputer integration (uses the official `@opencomputer/sdk` —
no hand-rolled client); it leads with `Sandbox.create` + `agent.start` and keeps
everything else in `lib/`, out of the way.

```
src/index.ts        OpenComputer: triageOnOpenComputer + sweep, then the Hono routes
src/lib/env.ts      Env bindings
src/lib/views.ts    install pages (HTML)
src/lib/auth.ts     OAuth begin/complete
src/lib/store.ts    KV: connections, run→recipient, OAuth state
src/lib/findings.ts verdict type + email formatting/send
src/lib/gmail.ts    Gmail clients: googleOAuth (tokens) + mailbox (read/label)
src/lib/resend.ts   email send
src/lib/prompt.ts   triage system prompt + per-report task
setup.ts            one-time OC secret store (via @opencomputer/sdk SecretStore)
scripts/gmail-auth.mjs   one-time CLI refresh-token minting (alt to /connect)
```

## Why the callback (vs the agent sending directly)

A first cut let the agent call Resend itself. Live testing showed the model
choosing its own recipient (it emailed an address it found in the repo). Moving the
send to the Worker makes recipient + sender non-model-controlled, removes the Resend
key from the sandbox, and shrinks the sandbox's egress. Cost: the Worker must be
deployed (the cloud sandbox can't reach `localhost`), so testing is against the
deployed Worker, not `wrangler dev`.

## Notes

- At-most-once: the mail is marked read on dispatch; a failed run isn't retried
  (fine for a demo).
- `/report` is a public endpoint guarded only by the shared `TRIAGE_TOKEN`. Adequate
  for a demo; a per-run token (needs KV/DO state) would be stronger.
