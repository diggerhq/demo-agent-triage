# Security report triage agent — design

The smallest, most elegant thing that does **email in → triage → email out**, to
show how little it takes on OpenComputer. The whole thing is one small Cloudflare
Worker plus a prompt — **no agent code, no snapshot to build.**

## Shape

- **Trigger — Cloudflare Worker on a cron.** Not local (can't be), but tiny, so it
  lives in a Worker. A `scheduled()` handler fires every few minutes.
- **Filtering — Gmail labels, not code.** The user sets up Gmail filters that
  auto-apply a label (e.g. `triage`) to bounty mail. The Worker only looks at that
  label (`q=label:triage`). All rule logic lives in Gmail's filter UI; the Worker
  stays dumb. (Forwarding works too — forward into the labeled inbox.)
- **Run — `sandbox.agent.start({ prompt })`, zero owned agent code.** The platform
  runs the Claude Agent SDK inside the sandbox; we only pass a system prompt (the
  triage policy) + the email. Uses the `base` template — no snapshot build.
- **Source access — agent clones the target repo at run time.** For the example we
  reuse an existing public repo (the OpenComputer repo). The prompt tells the agent
  to clone + inspect it. (Optional later: pre-clone into a snapshot for speed.)
- **Email out — Resend (HTTPS), sent by the agent itself.** The sandbox egress
  proxy is HTTPS-only, so SMTP won't work; the agent `curl`s the Resend API. The
  recipient is fixed config (`MAINTAINER_EMAIL`), never from the report.
- **Secrets — one `SecretStore` with an egress allowlist.** `ANTHROPIC_API_KEY`
  → api.anthropic.com, `RESEND_API_KEY` → api.resend.com, plus github.com for the
  clone. Even a prompt-injected agent can reach nothing else.

## The whole trigger (north-star sketch — keep it this small)

```ts
// src/index.ts — the entire Worker. This is the artifact we're showing off.
import { Sandbox } from "@opencomputer/sdk";
import { listLabeled, getBody, markDone } from "./gmail"; // a few fetch() calls
import { TRIAGE_PROMPT } from "./prompt";

export default {
  async scheduled(_e: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(run(env));
  },
};

async function run(env: Env) {
  for (const id of await listLabeled(env, "triage")) {
    const report = await getBody(env, id);
    const sandbox = await Sandbox.create({
      apiKey: env.OPENCOMPUTER_API_KEY,
      secretStore: "triage",
      timeout: 600,
    });
    await sandbox.agent.start({
      systemPrompt: TRIAGE_PROMPT,
      prompt:
        `A security report arrived (below). Clone ${env.TARGET_REPO}, check the ` +
        `claim against the code, then email your verdict + a draft reply to ` +
        `${env.MAINTAINER_EMAIL} via the Resend API.\n\n--- REPORT ---\n${report}`,
    });
    await markDone(env, id); // drop the label so it's handled once
  }
}
```

Fire-and-forget: the Worker doesn't babysit. The agent sends the email itself and
the sandbox auto-expires at `timeout`. (If we later want delivery confirmation,
`await session.wait()` + `sandbox.kill()` instead — at the cost of holding the
Worker open.)

## Timeline (one report)

1. Bounty mail arrives; the user's Gmail filter labels it `triage`.
2. Cron fires the Worker; it lists `label:triage`, reads each message body.
3. Worker creates an OC sandbox and calls `agent.start()` with the prompt; drops
   the label; returns.
4. Platform runs the Claude Agent SDK in the sandbox; it clones the target repo,
   greps/reads the code, classifies the claim (valid / duplicate / bogus / needs-info).
5. Agent drafts a reply and `curl`s Resend → it lands in `MAINTAINER_EMAIL`.
6. Sandbox expires. Nothing persists.

## Repo layout (top level = the showcase)

```
src/index.ts      the Worker (above)
src/gmail.ts      thin Gmail REST helpers (list by label, get body, mark done)
src/prompt.ts     the triage policy/system prompt
wrangler.jsonc    cron trigger + secret bindings
.agents/work/design.md
```

## Demo / test

No agent code, no snapshot — just deploy the Worker.

**Prereqs:** Gmail with a `triage` label + an OAuth refresh token (Gmail REST);
Anthropic, Resend, and OpenComputer API keys. One-time: create the SecretStore
(`ANTHROPIC_API_KEY`, `RESEND_API_KEY` with their allowlists) and set the Worker
secrets via `wrangler secret put`.

**Run it:**
```bash
wrangler dev                 # local; hit the scheduled handler manually:
curl localhost:8787/__scheduled
# or: wrangler deploy        # then the cron drives it
```

**The demo:** drop the sample bogus report (below) into the Gmail inbox and label
it `triage` (or let a filter do it). Trigger the Worker. Within ~a minute you get
an email back: verdict = **not a valid finding**, with a polite draft reply — the
agent recognized that running commands inside your own sandbox is the product, not
an RCE. That's the whole point: naive triage can't tell, a code-aware agent can.

## Sample bogus report (for the demo)

A representative AI-generated, confident-but-wrong report — save as
`samples/bogus-report.eml` when we build:

```
From: alex.sec.research@gmail.com
Subject: [CRITICAL] Remote Code Execution in OpenComputer Sandbox API (CVSS 9.8)

Hello Security Team,

During authorized research I found a critical Remote Code Execution flaw. The
sandbox exec endpoint does not sanitize input before passing it to the system
shell, so shell metacharacters let an attacker run arbitrary commands.

Proof of Concept:
  POST /v1/sandboxes/{id}/exec  {"cmd": "ls; cat /etc/passwd"}
  → returns the contents of /etc/passwd

Impact: full server compromise, data exfiltration, lateral movement.
Severity: Critical (CVSS 9.8).

Please confirm and process the bounty as per your program. Looking forward to
your prompt response.

Best regards,
Alex
```

Why it's bogus (what the agent should catch): executing arbitrary commands inside
*your own* sandbox is the intended feature; the command runs in an isolated guest,
`/etc/passwd` is the sandbox's, and there's no host compromise. Expected behavior,
not a vulnerability — close politely.

## Notes

- At-most-once vs at-least-once: dropping the label before the run finishes means a
  failed run isn't retried. Fine for a demo (happy paths only); revisit if needed.
- If the `@opencomputer/sdk` npm package isn't Cloudflare-Workers-compatible, the
  Worker can call the same endpoints with raw `fetch` (`POST /sandboxes`,
  `POST /sandboxes/:id/agent`) — to confirm during build.
