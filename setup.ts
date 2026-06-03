// One-time: create/update the OpenComputer secret store the agent uses — its only
// secret (ANTHROPIC_API_KEY) plus a tight egress allowlist. Resend lives on the
// Worker, not the agent.
//
//   npm run setup
//
// Reads OPENCOMPUTER_API_KEY, ANTHROPIC_API_KEY, and WORKER_HOST (the deployed
// Worker host, so the sandbox may POST findings back to it) from .env or the shell.

import { readFileSync, existsSync } from "node:fs";
import { SecretStore } from "@opencomputer/sdk";

loadDotenv(".env");

const cfg = { apiKey: need("OPENCOMPUTER_API_KEY"), apiUrl: process.env.OC_API_URL };
const name = process.env.SECRET_STORE ?? "triage";
const egressAllowlist = ["api.anthropic.com", "github.com", "codeload.github.com", need("WORKER_HOST")];

const store = await SecretStore.create({ name, egressAllowlist, ...cfg }).catch(async () => {
  const existing = (await SecretStore.list(cfg)).find((s) => s.name === name);
  if (!existing) throw new Error(`could not create or find secret store "${name}"`);
  return existing;
});
await SecretStore.update(store.id, { egressAllowlist, ...cfg }); // keep the allowlist current on re-runs
await SecretStore.setSecret(store.id, "ANTHROPIC_API_KEY", need("ANTHROPIC_API_KEY"), { allowedHosts: ["api.anthropic.com"], ...cfg });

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
