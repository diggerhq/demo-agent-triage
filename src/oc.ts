// Minimal OpenComputer REST client — only the calls this demo needs.
// Pure fetch, so the same file runs in both Cloudflare Workers and Node (setup.ts).

const DEFAULT_API = "https://app.opencomputer.dev";

function api(base: string = DEFAULT_API): string {
  const b = base.replace(/\/+$/, "");
  return b.endsWith("/api") ? b : `${b}/api`;
}

export interface OC {
  apiUrl?: string;
  apiKey: string;
}

const h = (apiKey: string) => ({ "Content-Type": "application/json", "X-API-Key": apiKey });

async function ok(r: Response, what: string) {
  if (!r.ok) throw new Error(`${what}: ${r.status} ${await r.text()}`);
  return r;
}

// ── Secret store (one-time setup) ──────────────────────────────────────────

export async function createSecretStore(oc: OC, name: string, egressAllowlist: string[]) {
  const r = await fetch(`${api(oc.apiUrl)}/secret-stores`, {
    method: "POST", headers: h(oc.apiKey), body: JSON.stringify({ name, egressAllowlist }),
  });
  return (await (await ok(r, "create secret store")).json()) as { id: string; name: string };
}

export async function listSecretStores(oc: OC) {
  const r = await fetch(`${api(oc.apiUrl)}/secret-stores`, { headers: h(oc.apiKey) });
  return (await (await ok(r, "list secret stores")).json()) as Array<{ id: string; name: string }>;
}

export async function updateSecretStore(oc: OC, storeId: string, egressAllowlist: string[]) {
  const r = await fetch(`${api(oc.apiUrl)}/secret-stores/${storeId}`, {
    method: "PUT", headers: h(oc.apiKey), body: JSON.stringify({ egressAllowlist }),
  });
  await ok(r, "update secret store");
}

export async function setSecret(oc: OC, storeId: string, name: string, value: string, allowedHosts: string[]) {
  const r = await fetch(`${api(oc.apiUrl)}/secret-stores/${storeId}/secrets/${name}`, {
    method: "PUT", headers: h(oc.apiKey), body: JSON.stringify({ value, allowedHosts }),
  });
  await ok(r, `set secret ${name}`);
}

// ── Sandbox + agent (per report) ───────────────────────────────────────────

export async function createSandbox(oc: OC, opts: { secretStore: string; timeout?: number; envs?: Record<string, string> }) {
  const r = await fetch(`${api(oc.apiUrl)}/sandboxes`, {
    method: "POST", headers: h(oc.apiKey),
    body: JSON.stringify({ templateID: "base", timeout: opts.timeout ?? 600, secretStore: opts.secretStore, envs: opts.envs }),
  });
  return (await (await ok(r, "create sandbox")).json()) as { sandboxID: string; status: string };
}

export async function waitForRunning(oc: OC, id: string, tries = 30) {
  for (let i = 0; i < tries; i++) {
    const r = await fetch(`${api(oc.apiUrl)}/sandboxes/${id}`, { headers: h(oc.apiKey) });
    if (r.ok && ((await r.json()) as { status: string }).status === "running") return;
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`sandbox ${id} not running after ${tries}s`);
}

// Fire-and-forget: start the platform-managed Claude agent and return. We do NOT
// open the event WebSocket — the agent emails its result itself.
export async function startAgent(oc: OC, id: string, agent: { systemPrompt: string; prompt: string; allowedTools?: string[]; maxTurns?: number }) {
  const r = await fetch(`${api(oc.apiUrl)}/sandboxes/${id}/agent`, {
    method: "POST", headers: h(oc.apiKey),
    body: JSON.stringify({
      systemPrompt: agent.systemPrompt,
      prompt: agent.prompt,
      allowedTools: agent.allowedTools ?? ["Bash", "Read", "Grep", "Glob"],
      permissionMode: "bypassPermissions",
      maxTurns: agent.maxTurns ?? 50,
    }),
  });
  return (await (await ok(r, "start agent")).json()) as { sessionID: string };
}
