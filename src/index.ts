// demo-agent-triage — the entire trigger.
//
// On a cron, read Gmail messages the user's filters labeled `triage`, and for
// each one launch a Claude agent inside an OpenComputer sandbox. The agent clones
// the source, checks the claim, and emails a draft verdict to the maintainer.
// We own no agent code and build no snapshot — we just pass a prompt.

import { createSandbox, waitForRunning, startAgent, type OC } from "./oc";
import { TRIAGE_PROMPT, buildTask } from "./prompt";
import { listUnread, getMessageText, markRead } from "./gmail";

export interface Env {
  // OpenComputer
  OPENCOMPUTER_API_KEY: string; // secret
  OC_API_URL?: string;          // var (default https://app.opencomputer.dev)
  SECRET_STORE: string;         // var — OC store holding the agent's Anthropic + Resend keys
  // triage config
  TARGET_REPO: string;          // var — repo the agent checks the claim against
  MAINTAINER_EMAIL: string;     // var — where drafts go (never taken from the report)
  // Gmail (only needed for the cron sweep, not for POST /test)
  GMAIL_LABEL: string;          // var
  GMAIL_CLIENT_ID?: string;     // secret
  GMAIL_CLIENT_SECRET?: string; // secret
  GMAIL_REFRESH_TOKEN?: string; // secret
}

export default {
  async scheduled(_c: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(sweep(env));
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === "/__scheduled") {
      ctx.waitUntil(sweep(env));
      return new Response("sweeping\n");
    }
    if (pathname === "/test" && req.method === "POST") {
      // Test the OC → Claude → Resend path with no Gmail: body = the report text.
      const report = await req.text();
      const subject = new URL(req.url).searchParams.get("subject") ?? "Security report";
      return Response.json(await triage(env, { report, subject }));
    }
    return new Response("POST /test (body = report text)  ·  GET /__scheduled\n");
  },
};

// One report: spin up a sandbox, hand Claude the prompt, return. The agent does
// the rest (clone, verify, email) and the sandbox hibernates when idle.
async function triage(env: Env, msg: { report: string; subject: string }) {
  const oc: OC = { apiUrl: env.OC_API_URL, apiKey: env.OPENCOMPUTER_API_KEY };
  const { sandboxID } = await createSandbox(oc, { secretStore: env.SECRET_STORE, timeout: 600 });
  await waitForRunning(oc, sandboxID);
  const { sessionID } = await startAgent(oc, sandboxID, {
    systemPrompt: TRIAGE_PROMPT,
    prompt: buildTask({ report: msg.report, subject: msg.subject, repo: env.TARGET_REPO, maintainer: env.MAINTAINER_EMAIL }),
  });
  return { sandboxID, sessionID };
}

async function sweep(env: Env) {
  for (const id of await listUnread(env)) {
    const { subject, body } = await getMessageText(env, id);
    await triage(env, { report: body, subject });
    await markRead(env, id);
  }
}
