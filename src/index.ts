// demo-agent-triage — triage security reports with a Claude agent on OpenComputer.
//
// This file is the OpenComputer integration. Everything else (Gmail, OAuth, KV,
// HTML, email) lives in ./lib and is deliberately kept out of the way.

import { Sandbox } from "@opencomputer/sdk";
import { Hono } from "hono";

import type { Env } from "./lib/env";
import { TRIAGE_PROMPT, buildTask } from "./lib/prompt";
import { type Findings, type Report, sendFindings } from "./lib/findings";
import { listConnections, rememberRun, takeRun } from "./lib/store";
import { googleOAuth, mailbox } from "./lib/gmail";
import { beginInstall, completeInstall } from "./lib/auth";
import { landingPage, connectedPage, noticePage } from "./lib/views";

const SANDBOX_TTL_SECONDS = 600;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Raw DELETE rather than Sandbox.connect().kill() — connecting to a sandbox
// that already idled into hibernation would wake it just to destroy it.
async function destroySandbox(env: Env, sandboxId: string): Promise<void> {
  await fetch(`${env.OC_API_URL}/api/sandboxes/${sandboxId}`, {
    method: "DELETE",
    headers: { "X-API-Key": env.OPENCOMPUTER_API_KEY },
  });
}

// ─────────────────────────────────────────────────────────────────────────────
//  OpenComputer: triage one report inside a throwaway sandbox.
//
//  Spin up a sandbox bound to our secret store (the agent's ANTHROPIC_API_KEY and
//  a per-host egress allowlist), then hand a Claude agent the prompt. The agent
//  clones the source, verifies the claim, and POSTs its findings back to /report —
//  we own no agent code, just the prompt.
// ─────────────────────────────────────────────────────────────────────────────
async function triageOnOpenComputer(env: Env, report: Report) {
  const runId = crypto.randomUUID();

  const sandbox = await Sandbox.create({
    apiKey: env.OPENCOMPUTER_API_KEY,
    apiUrl: env.OC_API_URL,
    secretStore: env.SECRET_STORE,
    timeout: SANDBOX_TTL_SECONDS,
    envs: { TRIAGE_TOKEN: env.TRIAGE_TOKEN, RUN_ID: runId },
  });

  // Recipient resolved server-side, never by the agent. Recorded after create
  // so /report also knows which sandbox to kill once findings arrive.
  await rememberRun(env, runId, { recipient: report.recipient, sandboxId: sandbox.sandboxId });

  for (let i = 0; i < 30 && !(await sandbox.isRunning()); i++) await sleep(1000);

  await sandbox.agent.start({
    systemPrompt: TRIAGE_PROMPT,
    prompt: buildTask({ report: report.body, subject: report.subject, repo: env.TARGET_REPO, callbackUrl: env.CALLBACK_URL }),
    allowedTools: ["Bash", "Read", "Grep", "Glob"],
    permissionMode: "bypassPermissions",
  });

  return { sandboxId: sandbox.sandboxId, recipient: report.recipient };
}

// Sweep every connected mailbox's `triage` label and triage each unread report.
async function sweep(env: Env) {
  const oauth = googleOAuth(env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET);
  const connections = await listConnections(env);
  const processed: Array<{ email: string; dispatched?: number; error?: string }> = [];

  for (const conn of connections) {
    try {
      const inbox = mailbox(await oauth.accessToken(conn.refreshToken));
      const ids = await inbox.unreadLabeled(env.GMAIL_LABEL);
      for (const id of ids) {
        const { subject, body } = await inbox.message(id);
        await triageOnOpenComputer(env, { subject, body, recipient: conn.email });
        await inbox.markRead(id);
      }
      processed.push({ email: conn.email, dispatched: ids.length });
    } catch (e) {
      processed.push({ email: conn.email, error: (e as Error).message });
    }
  }
  return { connections: connections.length, processed };
}

// ── HTTP plumbing (the interesting part is above; this just wires it up) ──────
const app = new Hono<{ Bindings: Env }>();
app.use("*", async (c, next) => { await next(); c.header("Cache-Control", "no-store"); });

app.get("/", (c) => c.html(landingPage()));
app.get("/connect", async (c) => c.redirect(await beginInstall(c.env)));
app.get("/oauth/callback", async (c) => {
  const r = await completeInstall(c.env, c.req.query("code"), c.req.query("state"));
  return r.ok ? c.html(connectedPage(r.email)) : c.html(noticePage(r.message), 400);
});

app.post("/report", async (c) => {
  if (c.req.header("X-Triage-Token") !== c.env.TRIAGE_TOKEN) return c.text("forbidden", 403);
  const run = await takeRun(c.env, c.req.header("X-Run-Id"));
  if (!run) return c.text("unknown or expired run", 400);
  const emailId = await sendFindings(c.env, run.recipient, await c.req.json<Findings>());
  // Findings delivered — the sandbox's job is done. Kill it instead of letting
  // it idle into hibernation (hibernated sandboxes accumulate forever).
  if (run.sandboxId) c.executionCtx.waitUntil(destroySandbox(c.env, run.sandboxId));
  return c.json({ ok: true, emailId });
});

app.post("/test", async (c) =>
  c.json(await triageOnOpenComputer(c.env, {
    body: await c.req.text(),
    subject: c.req.query("subject") ?? "Security report",
    recipient: c.env.MAINTAINER_EMAIL,
  })),
);
app.get("/__scheduled", async (c) => c.json(await sweep(c.env)));

export default {
  fetch: app.fetch,
  scheduled: (_event: ScheduledController, env: Env) => sweep(env),
};
