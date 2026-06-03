// One-time: create/update the OpenComputer secret store the agent uses — its only
// secret (ANTHROPIC_API_KEY) plus a tight egress allowlist. Resend lives on the
// Worker, not the agent.
//
//   npm run setup
//
// Reads OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, and WORKER_HOST (the deployed
// Worker host, so the sandbox may POST findings back to it) from .env or the shell.

import { readFileSync, existsSync } from "node:fs";
import { openComputer } from "./src/oc";

loadDotenv(".env");

const oc = openComputer({ apiKey: need("OPENCOMPUTER_API_KEY"), apiUrl: process.env.OC_API_URL });
const storeName = process.env.SECRET_STORE ?? "triage";
const egressAllowlist = ["api.anthropic.com", "github.com", "codeload.github.com", need("WORKER_HOST")];

const store = await oc.createSecretStore(storeName, egressAllowlist).catch(async () => {
  const existing = (await oc.listSecretStores()).find((s) => s.name === storeName);
  if (!existing) throw new Error(`could not create or find secret store "${storeName}"`);
  return existing;
});
await oc.updateEgressAllowlist(store.id, egressAllowlist); // keep the allowlist current on re-runs
await oc.putSecret(store.id, "ANTHROPIC_API_KEY", need("ANTHROPIC_API_KEY"), ["api.anthropic.com"]);

console.log(`✓ secret store "${store.name}" ready (egress: ${egressAllowlist.join(", ")})`);

function need(key: string): string {
  const v = process.env[key];
  if (!v) throw new Error(`missing ${key} (set it in .env or the shell)`);
  return v;
}

function loadDotenv(file: string): void {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
