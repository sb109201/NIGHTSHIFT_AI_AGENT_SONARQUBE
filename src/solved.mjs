// "This got solved" alerts. When a fix is truly solved (Tirion edited the file, the quality gate is OK and the issue is
// closed, which is status "fixed" in state/fixes.json), one short alert goes to every configured chat webhook (Slack,
// Discord, Google Chat) and to the email address. Failed, pending and dry-run fixes never send one. Each fix is marked
// as notified only after a 2xx reply, so a later report step does not repeat it; a send that failed is tried again.
import { FILES } from "./config.mjs";
import { send as sendEmail } from "./digest.mjs";
import { sendChat } from "./message.mjs";
import { loadProgress, saveProgress } from "./memory.mjs";

export function solvedText(fix, shiftId) {
  return [
    `Solved: ${fix.rule} at ${fix.file}:${fix.line}`,
    "Tirion edited the file, the SonarQube quality gate is OK and the issue is closed.",
    `Shift ${shiftId}. The fix is not committed or merged: review git diff first.`
  ].join("\n");
}

async function notifyOne(fix, shiftId) {
  const text = solvedText(fix, shiftId);
  const chat = await sendChat(text);
  const email = await sendEmail({ subject: `Night Shift solved: ${fix.rule} at ${fix.file}:${fix.line}`, body: text });
  const sent = [...chat.results.filter((r) => r.ok).map((r) => r.channel), ...(email?.ok ? ["email"] : [])];
  const failed = [...chat.results.filter((r) => !r.ok).map((r) => r.channel), ...(email && !email.ok ? ["email"] : [])];
  return { sent, failed };
}

/** Returns one honest line for the reports, or "" when there was nothing to send or nowhere to send it. */
export async function notifySolved() {
  const fixes = await loadProgress(FILES.fixes, {});
  const todo = Object.values(fixes).filter((f) => f.status === "fixed" && !f.notifiedAt);
  if (!todo.length) return "";
  const shiftId = (await loadProgress(FILES.shift, {})).runId ?? "unknown";
  const lines = [];
  for (const fix of todo) {
    const { sent, failed } = await notifyOne(fix, shiftId);
    if (sent.length) {
      fixes[fix.key] = { ...fixes[fix.key], notifiedAt: new Date().toISOString(), notifiedVia: sent };
      await saveProgress(FILES.fixes, fixes);
      lines.push(`${fix.rule} at ${fix.file}:${fix.line}: solved alert sent to ${sent.join(", ")}`);
    }
    if (failed.length) lines.push(`${fix.rule} at ${fix.file}:${fix.line}: solved alert NOT delivered to ${failed.join(", ")}`);
  }
  return lines.length ? `Solved alerts: ${lines.join("; ")}.` : "";
}
