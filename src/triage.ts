// The triage orchestration: turn one report into a sandboxed agent run, email the
// agent's findings, and sweep every connected mailbox.
import type { Env } from "./env";
import { openComputer } from "./oc";
import { googleOAuth, mailbox } from "./gmail";
import { sendEmail } from "./resend";
import { TRIAGE_PROMPT, buildTask } from "./prompt";
import { listConnections, rememberRun } from "./store";

const SANDBOX_TTL = 600;

export interface Findings {
  subject: string;
  classification: string;
  severity: string;
  confidence: string;
  evidence: string;
  analysis: string;
  draft_reply: string;
}

export interface Report {
  subject: string;
  body: string;
  recipient: string;
}

// Dispatch one report to a fresh sandbox. The agent clones the repo, triages, and
// POSTs its findings to /report — the recipient is remembered server-side by runId.
export async function dispatchTriage(env: Env, report: Report) {
  const oc = openComputer({ apiKey: env.OPENCOMPUTER_API_KEY, apiUrl: env.OC_API_URL });
  const runId = crypto.randomUUID();
  await rememberRun(env, runId, report.recipient);

  const sandbox = await oc.createSandbox({
    secretStore: env.SECRET_STORE,
    timeout: SANDBOX_TTL,
    envs: { TRIAGE_TOKEN: env.TRIAGE_TOKEN, RUN_ID: runId },
  });
  await oc.waitUntilRunning(sandbox.sandboxID);
  const session = await oc.startAgent(sandbox.sandboxID, {
    systemPrompt: TRIAGE_PROMPT,
    prompt: buildTask({ report: report.body, subject: report.subject, repo: env.TARGET_REPO, callbackUrl: env.CALLBACK_URL }),
  });

  return { sandboxId: sandbox.sandboxID, sessionId: session.sessionID, recipient: report.recipient };
}

// Email the agent's findings to the resolved recipient. Returns the Resend id.
export async function sendFindings(env: Env, recipient: string, findings: Findings): Promise<string> {
  const { id } = await sendEmail({
    apiKey: env.RESEND_API_KEY,
    from: env.RESEND_FROM,
    to: recipient,
    subject: `Triage: ${findings.subject} [${findings.classification}/${findings.severity}]`,
    text: formatFindings(findings),
  });
  return id;
}

function formatFindings(f: Findings): string {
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

export interface SweepResult {
  connections: number;
  processed: Array<{ email: string; dispatched?: number; error?: string }>;
}

// Sweep every connected mailbox's `triage` label, dispatching each unread report.
export async function sweepAll(env: Env): Promise<SweepResult> {
  const oauth = googleOAuth(env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET);
  const connections = await listConnections(env);
  const processed: SweepResult["processed"] = [];

  for (const conn of connections) {
    try {
      const inbox = mailbox(await oauth.accessToken(conn.refreshToken));
      const ids = await inbox.unreadLabeled(env.GMAIL_LABEL);
      for (const id of ids) {
        const { subject, body } = await inbox.message(id);
        await dispatchTriage(env, { subject, body, recipient: conn.email });
        await inbox.markRead(id);
      }
      processed.push({ email: conn.email, dispatched: ids.length });
    } catch (e) {
      processed.push({ email: conn.email, error: (e as Error).message });
    }
  }

  return { connections: connections.length, processed };
}
