// Worker-side email send. The recipient and from-address are controlled here —
// never by the agent.
export async function sendEmail(opts: { apiKey: string; from: string; to: string; subject: string; text: string }) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: opts.from, to: opts.to, subject: opts.subject, text: opts.text }),
  });
  if (!r.ok) throw new Error(`resend: ${r.status} ${await r.text()}`);
  return (await r.json()) as { id: string };
}
