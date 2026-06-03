// demo-agent-triage — self-serve security-report triage on OpenComputer.
//
// Users "install" by visiting /connect (Google OAuth); we store their Gmail
// refresh token in KV. On a cron, for each connected mailbox we read its `triage`
// label and, per report, launch a Claude agent in an OpenComputer sandbox. The
// agent clones the source, verifies the claim, and POSTs findings to /report; the
// Worker — not the agent — emails the draft back to that user. We own no agent code.

import { createSandbox, waitForRunning, startAgent, type OC } from "./oc";
import { TRIAGE_PROMPT, buildTask } from "./prompt";
import {
  exchangeCode, accessTokenFromRefresh, profileEmail,
  listUnread, getMessageText, markRead,
} from "./gmail";
import { sendEmail } from "./resend";

export interface Env {
  KV: KVNamespace;
  // OpenComputer
  OPENCOMPUTER_API_KEY: string;
  OC_API_URL?: string;
  SECRET_STORE: string;
  // triage
  TARGET_REPO: string;
  CALLBACK_URL: string;
  TRIAGE_TOKEN: string;
  MAINTAINER_EMAIL: string; // recipient for the no-Gmail POST /test path
  RESEND_API_KEY: string;
  RESEND_FROM: string;
  // Gmail OAuth (one client; per-user refresh tokens live in KV)
  GMAIL_LABEL: string;
  GMAIL_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET: string;
}

const SCOPE = "https://www.googleapis.com/auth/gmail.modify";

export default {
  async scheduled(_c: ScheduledController, env: Env, _ctx: ExecutionContext) {
    await sweepAll(env); // await (not waitUntil) so the sweep completes within the cron invocation
  },

  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;

    // ── Install flow ────────────────────────────────────────────────────────
    if (path === "/" || path === "/connect") {
      if (path === "/") return html(landing());
      const state = crypto.randomUUID();
      await env.KV.put(`state:${state}`, "1", { expirationTtl: 600 });
      const auth = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
        client_id: env.GMAIL_CLIENT_ID,
        redirect_uri: `${env.CALLBACK_URL}/oauth/callback`,
        response_type: "code", scope: SCOPE, access_type: "offline",
        prompt: "consent", state,
      });
      return Response.redirect(auth, 302);
    }

    if (path === "/oauth/callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      if (!code || !state || !(await env.KV.get(`state:${state}`))) return html(page("Invalid or expired link. Try /connect again."), 400);
      await env.KV.delete(`state:${state}`);
      const tok = await exchangeCode({ clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, code, redirectUri: `${env.CALLBACK_URL}/oauth/callback` });
      if (!tok.refresh_token) return html(page("No refresh token returned — remove this app at myaccount.google.com/permissions and reconnect."), 400);
      const email = await profileEmail(tok.access_token);
      await env.KV.put(`conn:${email}`, JSON.stringify({ email, refresh_token: tok.refresh_token, created_at: new Date().toISOString() }));
      return html(page(`✅ Connected <b>${email}</b>.<br><br>Label any security report <b>${env.GMAIL_LABEL}</b> in Gmail and you'll get a triaged draft reply by email.`));
    }

    // ── Agent callback: findings in → the Worker sends the email ─────────────
    if (path === "/report" && req.method === "POST") {
      if (req.headers.get("X-Triage-Token") !== env.TRIAGE_TOKEN) return new Response("forbidden", { status: 403 });
      const runId = req.headers.get("X-Run-Id") ?? "";
      const to = await env.KV.get(`run:${runId}`);
      if (!to) return new Response("unknown or expired run", { status: 400 });
      const f = (await req.json()) as Findings;
      const { id } = await sendEmail({
        apiKey: env.RESEND_API_KEY, from: env.RESEND_FROM, to,
        subject: `Triage: ${f.subject} [${f.classification}/${f.severity}]`,
        text: renderEmail(f),
      });
      await env.KV.delete(`run:${runId}`);
      return Response.json({ ok: true, emailId: id });
    }

    // ── Manual triggers ─────────────────────────────────────────────────────
    if (path === "/__scheduled") return Response.json(await sweepAll(env));
    if (path === "/test" && req.method === "POST") {
      const report = await req.text();
      const subject = url.searchParams.get("subject") ?? "Security report";
      return Response.json(await triage(env, { report, subject, recipient: env.MAINTAINER_EMAIL }));
    }
    return new Response("not found\n", { status: 404 });
  },
};

interface Findings { subject: string; classification: string; severity: string; confidence: string; evidence: string; analysis: string; draft_reply: string; }

function renderEmail(f: Findings): string {
  return [
    `Classification: ${f.classification}`,
    `Severity: ${f.severity}    Confidence: ${f.confidence}`,
    `Evidence: ${f.evidence}`, ``, `Analysis:`, f.analysis, ``, `Suggested reply:`, f.draft_reply,
  ].join("\n");
}

// One report: store run→recipient, spin up a sandbox, hand Claude the prompt.
async function triage(env: Env, msg: { report: string; subject: string; recipient: string }) {
  const oc: OC = { apiUrl: env.OC_API_URL, apiKey: env.OPENCOMPUTER_API_KEY };
  const runId = crypto.randomUUID();
  await env.KV.put(`run:${runId}`, msg.recipient, { expirationTtl: 3600 });
  const { sandboxID } = await createSandbox(oc, {
    secretStore: env.SECRET_STORE, timeout: 600,
    envs: { TRIAGE_TOKEN: env.TRIAGE_TOKEN, RUN_ID: runId },
  });
  await waitForRunning(oc, sandboxID);
  const { sessionID } = await startAgent(oc, sandboxID, {
    systemPrompt: TRIAGE_PROMPT,
    prompt: buildTask({ report: msg.report, subject: msg.subject, repo: env.TARGET_REPO, callbackUrl: env.CALLBACK_URL }),
  });
  return { sandboxID, sessionID, recipient: msg.recipient };
}

// Sweep every connected mailbox.
async function sweepAll(env: Env) {
  const { keys } = await env.KV.list({ prefix: "conn:" });
  const result: { connections: number; processed: unknown[] } = { connections: keys.length, processed: [] };
  for (const k of keys) {
    const conn = JSON.parse((await env.KV.get(k.name)) ?? "{}") as { email: string; refresh_token: string };
    if (!conn.refresh_token) continue;
    try {
      const at = await accessTokenFromRefresh({ clientId: env.GMAIL_CLIENT_ID, clientSecret: env.GMAIL_CLIENT_SECRET, refreshToken: conn.refresh_token });
      const ids = await listUnread(at, env.GMAIL_LABEL);
      let dispatched = 0;
      for (const id of ids) {
        const { subject, body } = await getMessageText(at, id);
        await triage(env, { report: body, subject, recipient: conn.email });
        await markRead(at, id);
        dispatched++;
      }
      result.processed.push({ email: conn.email, messages: ids.length, dispatched });
    } catch (e) {
      result.processed.push({ email: conn.email, error: (e as Error).message });
    }
  }
  return result;
}

// ── tiny HTML helpers ───────────────────────────────────────────────────────
function html(body: string, status = 200) { return new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } }); }
function page(msg: string) { return `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><div style="font:16px/1.6 system-ui;max-width:32rem;margin:12vh auto;padding:0 1.25rem;color:#111">${msg}</div>`; }
function landing() { return page(`<h2 style="font-weight:650">Security report triage</h2><p>Connect your Gmail and any message you label <b>triage</b> gets reviewed against the source code by a sandboxed agent, with a draft reply emailed back to you.</p><p><a href="/connect" style="display:inline-block;background:#111;color:#fff;text-decoration:none;padding:.6rem 1rem;border-radius:.5rem">Connect Gmail →</a></p>`); }
