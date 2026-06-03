// Two small Gmail clients: Google OAuth (token exchange/refresh) and a mailbox
// bound to an access token. The user's filters decide what gets the `triage`
// label — we only read that label.

const OAUTH_TOKEN = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

const form = (fields: Record<string, string>) => ({
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams(fields),
});

export function googleOAuth(clientId: string, clientSecret: string) {
  const creds = { client_id: clientId, client_secret: clientSecret };
  return {
    async exchangeCode(code: string, redirectUri: string) {
      const res = await fetch(OAUTH_TOKEN, form({ ...creds, code, redirect_uri: redirectUri, grant_type: "authorization_code" }));
      if (!res.ok) throw new Error(`gmail code exchange: ${res.status} ${await res.text()}`);
      return (await res.json()) as { access_token: string; refresh_token?: string };
    },
    async accessToken(refreshToken: string): Promise<string> {
      const res = await fetch(OAUTH_TOKEN, form({ ...creds, refresh_token: refreshToken, grant_type: "refresh_token" }));
      if (!res.ok) throw new Error(`gmail token refresh: ${res.status} ${await res.text()}`);
      return ((await res.json()) as { access_token: string }).access_token;
    },
  };
}

export function mailbox(accessToken: string) {
  const auth = { Authorization: `Bearer ${accessToken}` };
  const get = async (path: string, what: string) => {
    const res = await fetch(`${GMAIL}${path}`, { headers: auth });
    if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  return {
    async address(): Promise<string> {
      return ((await get("/profile", "gmail profile")) as { emailAddress: string }).emailAddress;
    },

    async unreadLabeled(label: string): Promise<string[]> {
      const q = encodeURIComponent(`label:${label} is:unread`);
      const data = (await get(`/messages?q=${q}`, "gmail list")) as { messages?: { id: string }[] };
      return (data.messages ?? []).map((m) => m.id);
    },

    async message(id: string): Promise<{ subject: string; body: string }> {
      const msg = (await get(`/messages/${id}?format=full`, "gmail get")) as { payload: MailPart };
      const subject = (msg.payload.headers ?? []).find((h) => h.name.toLowerCase() === "subject")?.value ?? "(no subject)";
      return { subject, body: extractText(msg.payload) };
    },

    // Clear UNREAD so the `is:unread` query won't pick it up again.
    async markRead(id: string): Promise<void> {
      await fetch(`${GMAIL}/messages/${id}/modify`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ removeLabelIds: ["UNREAD"] }),
      });
    },
  };
}

interface MailPart {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: MailPart[];
}

function extractText(part: MailPart): string {
  if (part.mimeType === "text/plain" && part.body?.data) return decodeBase64Url(part.body.data);
  if (part.parts) {
    const plain = part.parts.map(extractText).filter(Boolean).join("\n");
    if (plain.trim()) return plain;
  }
  if (part.mimeType === "text/html" && part.body?.data) return decodeBase64Url(part.body.data).replace(/<[^>]+>/g, " ");
  return "";
}

function decodeBase64Url(data: string): string {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  return new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
}
