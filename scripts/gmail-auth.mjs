// One-time helper to get a Gmail refresh token via a localhost OAuth loopback.
//
//   node scripts/gmail-auth.mjs        (reads GMAIL_CLIENT_ID / GMAIL_CLIENT_SECRET from .env)
//
// Prereqs: a Google Cloud OAuth client of type "Desktop app" (loopback redirect
// is allowed automatically), Gmail API enabled, and your address added as a test
// user on the OAuth consent screen. Prints a refresh token to paste into the
// Worker (`wrangler secret put GMAIL_REFRESH_TOKEN`).

import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { exec } from "node:child_process";

if (existsSync(".env")) for (const l of readFileSync(".env", "utf8").split("\n")) {
  const m = l.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const CLIENT_ID = process.env.GMAIL_CLIENT_ID;
const CLIENT_SECRET = process.env.GMAIL_CLIENT_SECRET;
if (!CLIENT_ID || !CLIENT_SECRET) { console.error("set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET (in .env)"); process.exit(1); }

const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}`;
const SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const authUrl = "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({
  client_id: CLIENT_ID, redirect_uri: REDIRECT, response_type: "code",
  scope: SCOPE, access_type: "offline", prompt: "consent",
});

const server = createServer(async (req, res) => {
  const code = new URL(req.url, REDIRECT).searchParams.get("code");
  if (!code) { res.end("no code"); return; }
  const tok = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT, grant_type: "authorization_code" }),
  }).then((r) => r.json());
  res.end("Done — you can close this tab and return to the terminal.");
  if (tok.refresh_token) {
    console.log("\n✓ GMAIL_REFRESH_TOKEN:\n" + tok.refresh_token + "\n\nSet it with:  wrangler secret put GMAIL_REFRESH_TOKEN");
  } else {
    console.error("\nNo refresh_token returned:", tok);
  }
  server.close();
});

server.listen(PORT, () => {
  console.log("Opening browser for Google consent…\nIf it doesn't open, visit:\n" + authUrl + "\n");
  exec(`open "${authUrl}" || xdg-open "${authUrl}"`);
});
