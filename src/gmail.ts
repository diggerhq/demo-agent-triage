// Thin Gmail REST helpers. The user configures Gmail filters to auto-apply a
// label to bounty mail; we only read that label. All rule logic lives in Gmail,
// not here. Auth is an OAuth refresh token exchanged for a short-lived access token.
import type { Env } from "./index";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

async function accessToken(env: Env): Promise<string> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID!,
      client_secret: env.GMAIL_CLIENT_SECRET!,
      refresh_token: env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token",
    }),
  });
  if (!r.ok) throw new Error(`gmail token: ${r.status} ${await r.text()}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

export async function listUnread(env: Env): Promise<string[]> {
  const t = await accessToken(env);
  const q = encodeURIComponent(`label:${env.GMAIL_LABEL} is:unread`);
  const r = await fetch(`${GMAIL}/messages?q=${q}`, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(`gmail list: ${r.status} ${await r.text()}`);
  const data = (await r.json()) as { messages?: { id: string }[] };
  return (data.messages ?? []).map((m) => m.id);
}

export async function getMessageText(env: Env, id: string): Promise<{ subject: string; body: string }> {
  const t = await accessToken(env);
  const r = await fetch(`${GMAIL}/messages/${id}?format=full`, { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(`gmail get: ${r.status} ${await r.text()}`);
  const msg = (await r.json()) as { payload: MailPart };
  const headers = msg.payload.headers ?? [];
  const subject = headers.find((x) => x.name.toLowerCase() === "subject")?.value ?? "(no subject)";
  return { subject, body: extractText(msg.payload) };
}

// Mark handled by clearing UNREAD, so the `is:unread` query won't pick it up again.
export async function markRead(env: Env, id: string): Promise<void> {
  const t = await accessToken(env);
  await fetch(`${GMAIL}/messages/${id}/modify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
  });
}

interface MailPart {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: MailPart[];
}

function extractText(part: MailPart): string {
  if (part.mimeType === "text/plain" && part.body?.data) return decode(part.body.data);
  if (part.parts) {
    const plain = part.parts.map(extractText).filter(Boolean).join("\n");
    if (plain.trim()) return plain;
  }
  if (part.mimeType === "text/html" && part.body?.data) return decode(part.body.data).replace(/<[^>]+>/g, " ");
  return "";
}

function decode(b64url: string): string {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}
