# demo-agent-triage

A tiny OpenComputer example: a self-serve security-report triage service. Users
**connect their Gmail** with one click; anything they label `triage` gets reviewed
against the source code by a **Claude agent running inside an OpenComputer sandbox**,
and a draft reply is emailed back to them. We ship no agent code and build no
snapshot — we just pass the agent a prompt.

```
/connect (OAuth) ─▶ refresh token stored in KV
   cron ─▶ for each connected mailbox: read `triage` label ─▶ OpenComputer sandbox
        ─▶ Claude clones the repo, verifies the claim, POSTs findings to /report
   user ◀── Worker emails the draft ◀───────────────────────────────────┘
            (the Worker sends — the agent never picks the recipient)
```

Design: [`.agents/work/design.md`](.agents/work/design.md). The whole thing is
`src/index.ts` (+ thin `oc.ts` / `gmail.ts` / `resend.ts` helpers).

## Deploy

```bash
npm install
# OC secret store (the agent's only secret + egress allowlist) — set WORKER_HOST in .env first:
npm run setup
# Worker secrets:
npx wrangler secret put OPENCOMPUTER_API_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put TRIAGE_TOKEN          # any random string
npx wrangler secret put MAINTAINER_EMAIL      # recipient for the no-Gmail /test path
npx wrangler secret put GMAIL_CLIENT_ID
npx wrangler secret put GMAIL_CLIENT_SECRET
npm run deploy
```

`RESEND_FROM` must be a verified Resend domain (e.g. `triage@alerts.opencomputer.dev`).

## Google OAuth (one-time, for the install link)

In Google Cloud Console:
1. Enable the **Gmail API**.
2. **OAuth client ID → "Web application"**, and add this **Authorized redirect URI**:
   `https://<your-worker>.workers.dev/oauth/callback`
3. Consent screen: scope `gmail.modify`. For an internal team, set the app
   **Internal** (Google Workspace) — anyone in the org can connect, tokens don't
   expire, no verification. For external testers, set **External/Testing** and add
   them as test users (note: those refresh tokens expire after ~7 days until the app
   is verified — `gmail.modify` is a restricted scope).

## Use it

- **Install:** share `https://<your-worker>.workers.dev/connect`. Each person signs
  in, approves, and their mailbox is connected (refresh token stored in KV).
- **Label:** in Gmail, add a filter that applies the label `triage` to bounty mail.
- **Run:** enable `triggers.crons` in `wrangler.jsonc` + `npm run deploy`, or sweep
  on demand with `curl https://<your-worker>.workers.dev/__scheduled`.

## Test without Gmail

```bash
curl -X POST 'https://<your-worker>.workers.dev/test?subject=test' \
  --data-binary @samples/bogus-report.txt
```
Sends the draft to `MAINTAINER_EMAIL`. Watch with `npx wrangler tail`.

## Security

The report is untrusted, adversarial input. It runs in an isolated sandbox with a
per-host **egress allowlist** (Anthropic + GitHub + this Worker only). The agent
**cannot send email or choose the recipient** — it POSTs findings to `/report`
(authed by `TRIAGE_TOKEN`, scoped to a server-side run→recipient mapping); the
Worker sends to the connected user. Gmail scope is mailbox-wide, so connect a
dedicated/forwarded inbox if you don't want to grant full read access.
