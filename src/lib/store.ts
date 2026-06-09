// KV-backed persistence: Gmail connections, run→recipient mappings, and OAuth state.
import type { Env } from "./env";

export interface Connection {
  email: string;
  refreshToken: string;
  connectedAt: string;
}

const connKey = (email: string) => `conn:${email}`;
const runKey = (id: string) => `run:${id}`;
const stateKey = (s: string) => `state:${s}`;

const RUN_TTL = 3600; // a run's recipient need only outlive the agent
const STATE_TTL = 600; // OAuth round-trip

// ── Connections ────────────────────────────────────────────────────────────

export async function saveConnection(env: Env, conn: Connection): Promise<void> {
  await env.KV.put(connKey(conn.email), JSON.stringify(conn));
}

export async function listConnections(env: Env): Promise<Connection[]> {
  const { keys } = await env.KV.list({ prefix: "conn:" });
  const raw = await Promise.all(keys.map((k) => env.KV.get(k.name)));
  return raw.filter((s): s is string => s !== null).map(parseConnection);
}

// Tolerate the original snake_case records as well as current camelCase.
function parseConnection(raw: string): Connection {
  const o = JSON.parse(raw);
  return { email: o.email, refreshToken: o.refreshToken ?? o.refresh_token, connectedAt: o.connectedAt ?? o.created_at };
}

// ── Run → recipient + sandbox (so the agent never names the recipient, and
//    /report can kill the sandbox whose job is done) ──────────────────────────

export interface Run {
  recipient: string;
  sandboxId?: string;
}

export async function rememberRun(env: Env, runId: string, run: Run): Promise<void> {
  await env.KV.put(runKey(runId), JSON.stringify(run), { expirationTtl: RUN_TTL });
}

export async function takeRun(env: Env, runId: string | undefined): Promise<Run | null> {
  if (!runId) return null;
  const raw = await env.KV.get(runKey(runId));
  if (!raw) return null;
  await env.KV.delete(runKey(runId));
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed as Run;
  } catch {
    // fall through — record predates the JSON shape
  }
  return { recipient: raw };
}

// ── OAuth CSRF state ─────────────────────────────────────────────────────────

export async function issueState(env: Env): Promise<string> {
  const state = crypto.randomUUID();
  await env.KV.put(stateKey(state), "1", { expirationTtl: STATE_TTL });
  return state;
}

export async function consumeState(env: Env, state: string | undefined): Promise<boolean> {
  if (!state || !(await env.KV.get(stateKey(state)))) return false;
  await env.KV.delete(stateKey(state));
  return true;
}
