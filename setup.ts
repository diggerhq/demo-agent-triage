// One-time: create/update the OpenComputer secret store the agent uses, with a
// tight egress allowlist, and load the agent's only secret (ANTHROPIC_API_KEY).
//
//   npm run setup
//
// Reads from the shell env or a local .env file:
//   OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, WORKER_HOST
// WORKER_HOST is the deployed Worker host (e.g. demo-agent-triage.<sub>.workers.dev)
// so the sandbox is allowed to POST findings back to it. Resend is NOT here — the
// Worker sends email, not the agent.

import { readFileSync, existsSync } from "node:fs";
import { createSecretStore, listSecretStores, updateSecretStore, setSecret, type OC } from "./src/oc";

if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/); // comment lines start with #, won't match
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
const allowlist = ["api.anthropic.com", "github.com", "codeload.github.com", need("WORKER_HOST")];

let store = await createSecretStore(oc, STORE, allowlist).catch(async () => {
  const found = (await listSecretStores(oc)).find((s) => s.name === STORE);
  if (!found) throw new Error(`could not create or find secret store "${STORE}"`);
  return found;
});
await updateSecretStore(oc, store.id, allowlist); // keep the allowlist current on re-runs
await setSecret(oc, store.id, "ANTHROPIC_API_KEY", need("ANTHROPIC_API_KEY"), ["api.anthropic.com"]);

console.log(`✓ secret store "${store.name}" ready (allowlist: ${allowlist.join(", ")}).`);
