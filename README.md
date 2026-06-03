# demo-agent-triage

A tiny OpenComputer example: a Cloudflare Worker that triages inbound
security/bounty reports and emails a draft reply to the maintainer. The triage
runs as a Claude agent **inside an OpenComputer sandbox** — we ship no agent code
and build no snapshot, we just pass it a prompt.

Design: [`.agents/work/design.md`](.agents/work/design.md).

```
Gmail label ─▶ Worker (cron) ─▶ OpenComputer sandbox ─▶ Claude clones the repo,
                                                         checks the claim, and
                                                         emails you a draft (Resend)
```

The whole trigger is `src/index.ts` (+ thin `oc.ts` / `gmail.ts` helpers). The
Worker holds only OpenComputer + Gmail creds; the agent's Anthropic + Resend keys
live in an OpenComputer secret store, egress-allowlisted per host.

## Test it

```bash
npm install

# 1. One-time: create the OC secret store with the agent's keys.
cp .env.example .env        # fill OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, RESEND_API_KEY
npm run setup

# 2. Configure the Worker.
#    - edit wrangler.jsonc vars: TARGET_REPO, MAINTAINER_EMAIL, SECRET_STORE
#    - cp .dev.vars.example .dev.vars   and fill OPENCOMPUTER_API_KEY

# 3. Run locally and fire the sample report through (no Gmail needed):
npm run dev
curl -X POST 'http://localhost:8787/test?subject=RCE+in+exec' \
  --data-binary @samples/bogus-report.txt
```

Within ~1–2 minutes you get an email at `MAINTAINER_EMAIL`: verdict **not a valid
finding**, with a polite draft — the agent recognized that running commands inside
your own sandbox is the product, not an RCE. (`onboarding@resend.dev` only
delivers to the Resend account owner's address, so set `MAINTAINER_EMAIL` to that.)

## Full cron flow (Gmail)

Add a Gmail filter that labels bounty mail `triage`, set the `GMAIL_*` secrets in
`.dev.vars` (or via `wrangler secret put`), then `curl localhost:8787/__scheduled`
to sweep once, or `npm run deploy` and let the cron drive it.
