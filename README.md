# demo-agent-triage

A tiny OpenComputer example: a self-serve security-report triage service. You
**connect your Gmail** with one click; anything you label `triage` gets reviewed
against the source code by a **Claude agent running inside an OpenComputer sandbox**,
and a draft reply is emailed back to you. We ship no agent code and build no
snapshot — we just pass the agent a prompt.

**Live:** https://demo-agent-triage.mo-b8f.workers.dev

```
/connect (Google OAuth) ─▶ refresh token stored in KV
   cron ─▶ for each connected mailbox: read `triage` label ─▶ OpenComputer sandbox
        ─▶ Claude clones the repo, verifies the claim, POSTs findings to /report
   you  ◀── Worker emails the draft ◀───────────────────────────────────┘
            (the Worker sends — the agent never picks the recipient)
```

## Try it

1. **Connect:** open **https://demo-agent-triage.mo-b8f.workers.dev/connect**, sign
   in with Google, and approve. (It's an internal/testing app, so you'll see a
   "Google hasn't verified this app" screen → **Advanced → Continue**. You must be
   added as a test user — ask the maintainer.)
2. **Label a report:** in Gmail, apply a label named **`triage`** to a security
   report (create the label if needed) and make sure the message is **unread**. Easy
   test: email yourself the contents of [`samples/bogus-report.txt`](samples/bogus-report.txt)
   and label it.
3. **Get the draft:** the cron sweeps every 5 minutes — shortly after, you'll get an
   email with the verdict (classification / severity / evidence) and a suggested
   reply. (A just-connected mailbox can take a few minutes to be picked up the first
   time; see the KV note below.)

That's it — no install in Gmail, no plugin. Connecting *is* the install; the only
in-Gmail step is the label/filter.

## How it's wired

- `src/index.ts` is the OpenComputer integration — `Sandbox.create` + `agent.start`
  via the official `@opencomputer/sdk`, then the Hono routes. Everything else (Gmail,
  OAuth, KV, HTML, email) lives in `src/lib/`, deliberately out of the way.
- Per-user Gmail refresh tokens live in Cloudflare **KV** (`conn:<email>`).
- The agent runs via `sandbox.agent.start({ prompt })` on the `base` template — no
  custom agent code, no snapshot.
- The agent POSTs findings to `/report`; the **Worker** sends the email (recipient
  resolved server-side from a `run:<id>` KV mapping, never chosen by the model).

> **KV note:** new connections are discovered via `KV.list`, which is eventually
> consistent — a brand-new mailbox may be missed by the *immediately* next sweep and
> picked up a few minutes later. (A connections-index key read via `KV.get` would
> make it instant; see `.agents/work/design.md`.)

## Deploy your own

```bash
npm install
# set WORKER_HOST in .env, then create the OC secret store + egress allowlist:
npm run setup
# Worker secrets:
for s in OPENCOMPUTER_API_KEY RESEND_API_KEY TRIAGE_TOKEN MAINTAINER_EMAIL \
         GMAIL_CLIENT_ID GMAIL_CLIENT_SECRET; do npx wrangler secret put $s; done
npm run deploy
```

`RESEND_FROM` (in `wrangler.jsonc`) must be a verified Resend domain. Enable the
`triggers.crons` line in `wrangler.jsonc` to turn on the 5-minute sweep, or trigger
once with `curl https://<your-worker>.workers.dev/__scheduled`.

### Google OAuth (for the install link)
Cloud Console → enable **Gmail API** → consent screen scope `gmail.modify` (Internal
for a Workspace = durable & no verification; External/Testing = add test users, ~7-day
token expiry) → **OAuth client, type "Web application"** with redirect URI
`https://<your-worker>.workers.dev/oauth/callback`.

## Test without Gmail

```bash
curl -X POST 'https://demo-agent-triage.mo-b8f.workers.dev/test?subject=test' \
  --data-binary @samples/bogus-report.txt
```
Triages immediately and emails the draft to `MAINTAINER_EMAIL`. Watch with
`npx wrangler tail`.

## Security

The report is untrusted, adversarial input. It runs in an isolated sandbox with a
per-host **egress allowlist** (Anthropic + GitHub + this Worker only). The agent
**cannot send email or choose the recipient** — it POSTs findings to `/report`
(authed by `TRIAGE_TOKEN`); the Worker sends. Gmail scope is mailbox-wide, so connect
a dedicated/forwarded inbox if you don't want to grant full read access.
