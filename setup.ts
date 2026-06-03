// One-time: create the OpenComputer secret store the agent uses, with a tight
// egress allowlist, and load the agent's secrets into it.
//
//   npm run setup
//
// Reads OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, RESEND_API_KEY from the shell
// env or a local .env file. These are the agent's secrets — they live in
// OpenComputer, never in the Worker.

import { readFileSync, existsSync } from "node:fs";
import { createSecretStore, listSecretStores, setSecret, type OC } from "./src/oc";

// tiny .env loader (no dependency)
if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`missing ${k} (set it in .env or the shell)`);
  return v;
};

const oc: OC = { apiUrl: process.env.OC_API_URL, apiKey: need("OPENCOMPUTER_API_KEY") };
const STORE = process.env.SECRET_STORE ?? "triage";

let store = await createSecretStore(oc, STORE, [
  "api.anthropic.com",      // the in-box Claude agent
  "api.resend.com",         // sending the draft
  "github.com",             // cloning the target repo
  "codeload.github.com",
]).catch(async () => {
  const found = (await listSecretStores(oc)).find((s) => s.name === STORE);
  if (!found) throw new Error(`could not create or find secret store "${STORE}"`);
  return found;
});

await setSecret(oc, store.id, "ANTHROPIC_API_KEY", need("ANTHROPIC_API_KEY"), ["api.anthropic.com"]);
await setSecret(oc, store.id, "RESEND_API_KEY", need("RESEND_API_KEY"), ["api.resend.com"]);

console.log(`✓ secret store "${store.name}" ready. Set SECRET_STORE="${store.name}" in wrangler.jsonc.`);
