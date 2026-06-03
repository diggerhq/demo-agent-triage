// demo-agent-triage — self-serve security-report triage on OpenComputer.
//
// Users connect their Gmail at /connect; on a cron we sweep each connected
// mailbox's `triage` label and triage every report in a fresh OpenComputer
// sandbox. The agent reports findings back to /report and the Worker emails the
// draft to that user. We own no agent code — we just pass a prompt.

import { Hono } from "hono";
import type { Env } from "./env";
import { landingPage, connectedPage, noticePage } from "./views";
import { beginInstall, completeInstall } from "./auth";
import { dispatchTriage, sweepAll, sendFindings, type Findings } from "./triage";
import { takeRun } from "./store";

const app = new Hono<{ Bindings: Env }>();

// Keep Cloudflare's edge from caching these dynamic responses.
app.use("*", async (c, next) => {
  await next();
  c.header("Cache-Control", "no-store");
});

// ── Install (self-serve Gmail connect) ──────────────────────────────────────
app.get("/", (c) => c.html(landingPage()));

app.get("/connect", async (c) => c.redirect(await beginInstall(c.env)));

app.get("/oauth/callback", async (c) => {
  const result = await completeInstall(c.env, c.req.query("code"), c.req.query("state"));
  return result.ok ? c.html(connectedPage(result.email)) : c.html(noticePage(result.message), 400);
});

// ── Agent callback: findings in → the Worker emails the draft ────────────────
app.post("/report", async (c) => {
  if (c.req.header("X-Triage-Token") !== c.env.TRIAGE_TOKEN) return c.text("forbidden", 403);
  const recipient = await takeRun(c.env, c.req.header("X-Run-Id"));
  if (!recipient) return c.text("unknown or expired run", 400);
  const emailId = await sendFindings(c.env, recipient, await c.req.json<Findings>());
  return c.json({ ok: true, emailId });
});

// ── Manual triggers ─────────────────────────────────────────────────────────
app.post("/test", async (c) =>
  c.json(
    await dispatchTriage(c.env, {
      body: await c.req.text(),
      subject: c.req.query("subject") ?? "Security report",
      recipient: c.env.MAINTAINER_EMAIL,
    }),
  ),
);

app.get("/__scheduled", async (c) => c.json(await sweepAll(c.env)));

export default {
  fetch: app.fetch,
  scheduled: (_event: ScheduledController, env: Env) => sweepAll(env),
};
