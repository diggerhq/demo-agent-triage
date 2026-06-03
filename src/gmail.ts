// Thin Gmail REST helpers. OAuth is per-user: each connected account has its own
// refresh token (stored in KV). The functions take an access token directly.

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN = "https://oauth2.googleapis.com/token";

// Exchange an authorization code (from the /oauth/callback redirect) for tokens.
export async function exchangeCode(opts: { clientId: string; clientSecret: string; code: string; redirectUri: string }) {
  const r = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: opts.code, client_id: opts.clientId, client_secret: opts.clientSecret,
      redirect_uri: opts.redirectUri, grant_type: "authorization_code",
    }),
  });
  if (!r.ok) throw new Error(`gmail code exchange: ${r.status} ${await r.text()}`);
  return (await r.json()) as { access_token: string; refresh_token?: string };
}

export async function accessTokenFromRefresh(opts: { clientId: string; clientSecret: string; refreshToken: string }) {
  const r = await fetch(TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: opts.clientId, client_secret: opts.clientSecret,
      refresh_token: opts.refreshToken, grant_type: "refresh_token",
    }),
  });
  if (!r.ok) throw new Error(`gmail token refresh: ${r.status} ${await r.text()}`);
  return ((await r.json()) as { access_token: string }).access_token;
}

export async function profileEmail(accessToken: string): Promise<string> {
  const r = await fetch(`${GMAIL}/profile`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`gmail profile: ${r.status} ${await r.text()}`);
  return ((await r.json()) as { emailAddress: string }).emailAddress;
}

export async function listUnread(accessToken: string, label: string): Promise<string[]> {
  const q = encodeURIComponent(`label:${label} is:unread`);
  const r = await fetch(`${GMAIL}/messages?q=${q}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`gmail list: ${r.status} ${await r.text()}`);
  const data = (await r.json()) as { messages?: { id: string }[] };
  return (data.messages ?? []).map((m) => m.id);
}

export async function getMessageText(accessToken: string, id: string): Promise<{ subject: string; body: string }> {
  const r = await fetch(`${GMAIL}/messages/${id}?format=full`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`gmail get: ${r.status} ${await r.text()}`);
  const msg = (await r.json()) as { payload: MailPart };
  const subject = (msg.payload.headers ?? []).find((x) => x.name.toLowerCase() === "subject")?.value ?? "(no subject)";
  return { subject, body: extractText(msg.payload) };
}

export async function markRead(accessToken: string, id: string): Promise<void> {
  await fetch(`${GMAIL}/messages/${id}/modify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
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
