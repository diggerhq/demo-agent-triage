# demo-agent-triage

A tiny OpenComputer example: a Cloudflare Worker that triages inbound
security/bounty reports and emails a draft reply to the maintainer. The triage
runs as a Claude agent **inside an OpenComputer sandbox** — we ship no agent code
and build no snapshot, we just pass it a prompt. The agent reports its findings
back to the Worker, and the **Worker** sends the email (it owns the recipient).

```
Gmail label ─▶ Worker (cron) ─▶ OpenComputer sandbox ─▶ Claude clones TARGET_REPO,
                                                         verifies the claim,
   maintainer  ◀── Worker /report ◀── POSTs findings ◀──┘  classifies + drafts
   (Resend)        (sends email)
```

Design: [`.agents/work/design.md`](.agents/work/design.md). The whole thing is
`src/index.ts` (+ thin `oc.ts` / `gmail.ts` / `resend.ts` helpers).

## Setup & deploy

```bash
npm install

# 1) OC secret store (the agent's only secret + its egress allowlist).
#    First deploy once to learn your Worker host, then:
cp .env.example .env     # OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, WORKER_HOST
npm run setup

# 2) Worker config: set CALLBACK_URL in wrangler.jsonc to your deployed URL,
#    then set the Worker secrets:
npx wrangler secret put OPENCOMPUTER_API_KEY
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put TRIAGE_TOKEN          # any random string
npx wrangler secret put MAINTAINER_EMAIL      # where drafts go

npm run deploy
```

`RESEND_FROM` must be a verified Resend domain (e.g. `triage@alerts.opencomputer.dev`).

## Test (no Gmail needed)

```bash
curl -X POST 'https://<your-worker>.workers.dev/test?subject=test' \
  --data-binary @samples/bogus-report.txt
```

Returns `{sandboxID, sessionID}`; ~1–2 min later the maintainer gets the triage
email. Watch it with `npx wrangler tail`.

## Gmail integration (the front door)

The Worker reads a Gmail label; your filters decide what gets labeled.

1. **Google Cloud:** create a project → enable the **Gmail API** → **OAuth consent
   screen** (External, in *Testing*, add your address as a test user) → **Credentials
   → OAuth client ID → Desktop app**. Note the client ID + secret.
2. **Mint a refresh token** (one-time, local):
   ```bash
   # put GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET in .env, then:
   npm run gmail-auth      # opens Google consent, prints GMAIL_REFRESH_TOKEN
   ```
   Scope is `gmail.modify` (read + mark-as-read).
3. **Set the Worker secrets:**
   ```bash
   npx wrangler secret put GMAIL_CLIENT_ID
   npx wrangler secret put GMAIL_CLIENT_SECRET
   npx wrangler secret put GMAIL_REFRESH_TOKEN
   ```
4. **Label:** in Gmail, create a filter (e.g. matching your bounty inbox/address)
   that applies the label **`triage`** (matches `GMAIL_LABEL`). Forwarding into that
   inbox works too.
5. **Enable the cron:** uncomment `triggers.crons` in `wrangler.jsonc`, `npm run
   deploy`. Or sweep on demand: `curl https://<your-worker>.workers.dev/__scheduled`.

## Security

The report is untrusted, adversarial input. It runs in an isolated sandbox with a
per-host **egress allowlist** (only Anthropic + GitHub + this Worker). The agent
**cannot send email or choose the recipient** — it only POSTs findings to `/report`
(authed by `TRIAGE_TOKEN`), and the Worker sends to a fixed `MAINTAINER_EMAIL`. A
human reviews and sends the final reply.
