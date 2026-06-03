// The agent's verdict, and how it's turned into an email to the report's recipient.
import type { Env } from "./env";
import { sendEmail } from "./resend";

export interface Report {
  subject: string;
  body: string;
  recipient: string;
}

export interface Findings {
  subject: string;
  classification: string;
  severity: string;
  confidence: string;
  evidence: string;
  analysis: string;
  draft_reply: string;
}

export async function sendFindings(env: Env, recipient: string, findings: Findings): Promise<string> {
  const { id } = await sendEmail({
    apiKey: env.RESEND_API_KEY,
    from: env.RESEND_FROM,
    to: recipient,
    subject: `Triage: ${findings.subject} [${findings.classification}/${findings.severity}]`,
    text: format(findings),
  });
  return id;
}

function format(f: Findings): string {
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
