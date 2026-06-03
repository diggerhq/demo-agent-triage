// Minimal server-rendered pages for the install flow.

const shell = (body: string) =>
  `<!doctype html>` +
  `<meta name="viewport" content="width=device-width,initial-scale=1">` +
  `<title>Security report triage</title>` +
  `<div style="font:16px/1.6 system-ui;max-width:32rem;margin:12vh auto;padding:0 1.25rem;color:#111">${body}</div>`;

export const landingPage = () =>
  shell(`
    <h2 style="font-weight:650;margin:0 0 .5rem">Security report triage</h2>
    <p>Connect your Gmail. Anything you label <b>triage</b> gets checked against the
       source code by a sandboxed agent, and a draft reply is emailed back to you.</p>
    <p><a href="/connect" style="display:inline-block;background:#111;color:#fff;
       text-decoration:none;padding:.6rem 1rem;border-radius:.5rem">Connect Gmail →</a></p>`);

export const connectedPage = (email: string) =>
  shell(`✅ Connected <b>${email}</b>.<br><br>
         Label any security report <b>triage</b> in Gmail and you'll get a triaged
         draft reply by email.`);

export const noticePage = (message: string) => shell(message);
