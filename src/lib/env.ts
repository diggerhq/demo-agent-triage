export interface Env {
  KV: KVNamespace;

  // OpenComputer
  OPENCOMPUTER_API_KEY: string;
  OC_API_URL?: string;
  SECRET_STORE: string;

  // Triage
  TARGET_REPO: string;
  CALLBACK_URL: string;
  TRIAGE_TOKEN: string;
  MAINTAINER_EMAIL: string;

  // Email (Resend)
  RESEND_API_KEY: string;
  RESEND_FROM: string;

  // Gmail OAuth (one client; per-user refresh tokens live in KV)
  GMAIL_LABEL: string;
  GMAIL_CLIENT_ID: string;
  GMAIL_CLIENT_SECRET: string;
}
