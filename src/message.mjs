// Optional six-line chat message. Written and sent only when SLACK_WEBHOOK_URL, DISCORD_WEBHOOK_URL or GOOGLE_CHAT_WEBHOOK_URL is already set.
// Delivery is claimed only after the webhook answers 2xx. A failed send is reported and never fails the shift.
// The webhook URL is a secret: it is never written to a file, a log line or an error message.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FILES } from "./config.mjs";

const SEND_TIMEOUT_MS = 10_000;
const escapeSlack = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const CHANNELS = [
  { name: "Slack", env: "SLACK_WEBHOOK_URL", body: (text) => ({ text: escapeSlack(text) }) },
  // Discord caps a message at 2000 characters; allowed_mentions stops issue text from pinging anyone.
  { name: "Discord", env: "DISCORD_WEBHOOK_URL", body: (text) => ({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } }) },
  // Google Chat incoming webhook (Google Workspace, or a free Chat space); it notifies on desktop and phone.
  { name: "Google Chat", env: "GOOGLE_CHAT_WEBHOOK_URL", body: (text) => ({ text: text.slice(0, 3900) }) }
];

export function buildMessage(model) {
  const c = model.counts;
  const stops = model.timeline.filter((t) => t.kind === "stop").length;
  const resumes = model.timeline.filter((t) => t.kind === "resume").length;
  return [
    `Night Shift ${model.shift.id} (${model.mode.label}); source: ${model.source}${model.source === "local" ? " (not a real SonarQube scan)" : ""}`,
    `Found ${c.found}, picked ${c.picked}, fixed (gate OK) ${c.fixed}, failed ${c.failed}, pending gate ${c.pending}, needs a human ${c.needsHuman}, dry-run only ${c.dryRun}.`,
    `Merge-ready: ${model.merge.ready ? "yes" : "no"}. Nothing is auto-merged.`,
    model.problems[0] ? `First problem: ${model.problems[0]}` : "No failures or open items are recorded in the state files.",
    `Stops: ${stops}, resumes: ${resumes}.`,
    "Details: reports/morning-dashboard.html on the machine that ran the shift."
  ].join("\n");
}

async function post(channel, url, text) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(channel.body(text)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    });
    // Discord answers a successful webhook with 204. Any 2xx is delivered.
    const ok = response.status >= 200 && response.status < 300;
    return { channel: channel.name, ok, detail: ok ? "delivered" : `HTTP ${response.status}` };
  } catch (error) {
    // error.message can contain the URL, so only a fixed description is kept.
    return { channel: channel.name, ok: false, detail: error.name === "TimeoutError" ? "timed out" : "request failed" };
  }
}

function describe(results) {
  if (!results.length) return "";
  const parts = results.map((r) => (r.ok ? `sent to ${r.channel}` : `NOT delivered to ${r.channel} (${r.detail})`));
  return `Chat message ${parts.join("; ")}.`;
}

/** Posts text to every configured webhook. Returns { results, failed, line }; results is empty when none is set. */
export async function sendChat(text) {
  const targets = CHANNELS.filter((c) => process.env[c.env]);
  const results = await Promise.all(targets.map((c) => post(c, process.env[c.env], text)));
  return { results, failed: results.some((r) => !r.ok), line: describe(results) };
}

/** Writes and sends the message when a webhook is set. Returns { file, results, failed, line } for the reports. */
export async function deliverMessage(model) {
  if (!CHANNELS.some((c) => process.env[c.env])) {
    rmSync(FILES.message, { force: true }); // never leave an older shift's message next to this shift's report
    return { file: undefined, results: [], failed: false, line: describe([]) };
  }
  const text = buildMessage(model);
  mkdirSync(dirname(FILES.message), { recursive: true });
  writeFileSync(FILES.message, `${text}\n`);
  return { file: FILES.message, ...(await sendChat(text)) };
}
