// demo-agent-triage — the entire trigger + callback.
//
// Inbound report (Gmail label, or POST /test) → launch a Claude agent in an
// OpenComputer sandbox. The agent clones the source, verifies the claim, and
// POSTs its findings back to /report. The Worker — not the agent — sends the
// email to a fixed maintainer address via Resend. We own no agent code.

import { createSandbox, waitForRunning, startAgent, type OC } from "./oc";
import { TRIAGE_PROMPT, buildTask } from "./prompt";
import { listUnread, getMessageText, markRead } from "./gmail";
import { sendEmail } from "./resend";

export interface Env {
  // OpenComputer
  OPENCOMPUTER_API_KEY: string; // secret
  OC_API_URL?: string;          // var
  SECRET_STORE: string;         // var — OC store: ANTHROPIC_API_KEY + egress allowlist
  // triage
  TARGET_REPO: string;          // var — repo the agent verifies claims against
  CALLBACK_URL: string;         // var — this Worker's public URL (agent posts findings here)
  TRIAGE_TOKEN: string;         // secret — shared: sandbox env + /report auth
  MAINTAINER_EMAIL: string;     // secret — fixed recipient (kept out of the public repo)
  RESEND_API_KEY: string;       // secret
  RESEND_FROM: string;          // var — verified sender, e.g. triage@alerts.opencomputer.dev
  // Gmail (cron sweep)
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

    // The agent finished and is reporting findings → the Worker sends the email.
    if (pathname === "/report" && req.method === "POST") {
      if (req.headers.get("X-Triage-Token") !== env.TRIAGE_TOKEN) return new Response("forbidden", { status: 403 });
      const f = (await req.json()) as Findings;
      const { id } = await sendEmail({
        apiKey: env.RESEND_API_KEY,
        from: env.RESEND_FROM,
        to: env.MAINTAINER_EMAIL,
        subject: `Triage: ${f.subject} [${f.classification}/${f.severity}]`,
        text: renderEmail(f),
      });
      return Response.json({ ok: true, emailId: id });
    }

    if (pathname === "/__scheduled") {
      ctx.waitUntil(sweep(env));
      return new Response("sweeping\n");
    }

    if (pathname === "/test" && req.method === "POST") {
      const report = await req.text();
      const subject = new URL(req.url).searchParams.get("subject") ?? "Security report";
      return Response.json(await triage(env, { report, subject }));
    }

    return new Response("POST /test (body=report)  ·  POST /report (agent callback)  ·  GET /__scheduled\n");
  },
};

interface Findings {
  subject: string;
  classification: string;
  severity: string;
  confidence: string;
  evidence: string;
  analysis: string;
  draft_reply: string;
}

function renderEmail(f: Findings): string {
  return [
    `Classification: ${f.classification}`,
    `Severity: ${f.severity}    Confidence: ${f.confidence}`,
    `Evidence: ${f.evidence}`,
    ``,
    `Analysis:`,
    f.analysis,
    ``,
    `Suggested reply:`,
    f.draft_reply,
  ].join("\n");
}

// One report: spin up a sandbox, hand Claude the prompt, return. The agent clones
// the repo, verifies, and POSTs findings to /report — which sends the email.
async function triage(env: Env, msg: { report: string; subject: string }) {
  const oc: OC = { apiUrl: env.OC_API_URL, apiKey: env.OPENCOMPUTER_API_KEY };
  const { sandboxID } = await createSandbox(oc, {
    secretStore: env.SECRET_STORE,
    timeout: 600,
    envs: { TRIAGE_TOKEN: env.TRIAGE_TOKEN },
  });
  await waitForRunning(oc, sandboxID);
  const { sessionID } = await startAgent(oc, sandboxID, {
    systemPrompt: TRIAGE_PROMPT,
    prompt: buildTask({ report: msg.report, subject: msg.subject, repo: env.TARGET_REPO, callbackUrl: env.CALLBACK_URL }),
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
