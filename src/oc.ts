// A small OpenComputer client — just the calls this demo needs. Pure fetch, so it
// runs in both Cloudflare Workers and Node (setup.ts).

const DEFAULT_API = "https://app.opencomputer.dev";

const apiBase = (url: string = DEFAULT_API): string => {
  const b = url.replace(/\/+$/, "");
  return b.endsWith("/api") ? b : `${b}/api`;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface SandboxSpec {
  secretStore: string;
  timeout?: number;
  envs?: Record<string, string>;
}

export interface AgentSpec {
  systemPrompt: string;
  prompt: string;
  allowedTools?: string[];
  maxTurns?: number;
}

export function openComputer(opts: { apiKey: string; apiUrl?: string }) {
  const base = apiBase(opts.apiUrl);
  const headers = { "Content-Type": "application/json", "X-API-Key": opts.apiKey };

  async function call(path: string, init: RequestInit, what: string): Promise<Response> {
    const res = await fetch(`${base}${path}`, { headers, ...init });
    if (!res.ok) throw new Error(`${what}: ${res.status} ${await res.text()}`);
    return res;
  }

  return {
    // ── Sandboxes + agents ──────────────────────────────────────────────────
    async createSandbox(spec: SandboxSpec) {
      const res = await call("/sandboxes", {
        method: "POST",
        body: JSON.stringify({ templateID: "base", timeout: spec.timeout ?? 600, secretStore: spec.secretStore, envs: spec.envs }),
      }, "create sandbox");
      return (await res.json()) as { sandboxID: string; status: string };
    },

    async waitUntilRunning(sandboxId: string, tries = 30): Promise<void> {
      for (let i = 0; i < tries; i++) {
        const res = await fetch(`${base}/sandboxes/${sandboxId}`, { headers });
        if (res.ok && ((await res.json()) as { status: string }).status === "running") return;
        await sleep(1000);
      }
      throw new Error(`sandbox ${sandboxId} did not become ready`);
    },

    // Fire-and-forget: start the platform-managed Claude agent and return. We don't
    // open the event stream — the agent reports back to the Worker itself.
    async startAgent(sandboxId: string, spec: AgentSpec) {
      const res = await call(`/sandboxes/${sandboxId}/agent`, {
        method: "POST",
        body: JSON.stringify({
          systemPrompt: spec.systemPrompt,
          prompt: spec.prompt,
          allowedTools: spec.allowedTools ?? ["Bash", "Read", "Grep", "Glob"],
          permissionMode: "bypassPermissions",
          maxTurns: spec.maxTurns ?? 50,
        }),
      }, "start agent");
      return (await res.json()) as { sessionID: string };
    },

    // ── Secret store (one-time setup) ───────────────────────────────────────
    async createSecretStore(name: string, egressAllowlist: string[]) {
      const res = await call("/secret-stores", { method: "POST", body: JSON.stringify({ name, egressAllowlist }) }, "create secret store");
      return (await res.json()) as { id: string; name: string };
    },

    async listSecretStores() {
      const res = await call("/secret-stores", {}, "list secret stores");
      return (await res.json()) as Array<{ id: string; name: string }>;
    },

    async updateEgressAllowlist(storeId: string, egressAllowlist: string[]): Promise<void> {
      await call(`/secret-stores/${storeId}`, { method: "PUT", body: JSON.stringify({ egressAllowlist }) }, "update secret store");
    },

    async putSecret(storeId: string, name: string, value: string, allowedHosts: string[]): Promise<void> {
      await call(`/secret-stores/${storeId}/secrets/${name}`, { method: "PUT", body: JSON.stringify({ value, allowedHosts }) }, "put secret");
    },
  };
}
