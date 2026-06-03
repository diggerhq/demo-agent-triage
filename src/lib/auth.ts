// The self-serve Gmail install flow: build the consent URL, then complete it by
// storing the user's refresh token.
import type { Env } from "./env";
import { googleOAuth, mailbox } from "./gmail";
import { issueState, consumeState, saveConnection } from "./store";

const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const redirectUri = (env: Env) => `${env.CALLBACK_URL}/oauth/callback`;

export async function beginInstall(env: Env): Promise<string> {
  const params = new URLSearchParams({
    client_id: env.GMAIL_CLIENT_ID,
    redirect_uri: redirectUri(env),
    response_type: "code",
    scope: SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: await issueState(env),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export type InstallResult = { ok: true; email: string } | { ok: false; message: string };

export async function completeInstall(env: Env, code?: string, state?: string): Promise<InstallResult> {
  if (!code || !(await consumeState(env, state))) {
    return { ok: false, message: "Invalid or expired link. Try /connect again." };
  }
  const tokens = await googleOAuth(env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET).exchangeCode(code, redirectUri(env));
  if (!tokens.refresh_token) {
    return { ok: false, message: "No refresh token returned — remove this app at myaccount.google.com/permissions and reconnect." };
  }
  const email = await mailbox(tokens.access_token).address();
  await saveConnection(env, { email, refreshToken: tokens.refresh_token, connectedAt: new Date().toISOString() });
  return { ok: true, email };
}
