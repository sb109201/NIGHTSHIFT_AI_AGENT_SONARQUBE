// Morning intelligence report: markdown, a static HTML page and a short digest, all built from the saved run, approvals,
// threads and audit log. Pending approvals are kept apart from findings. Nothing is claimed that the files do not show.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { sendChat } from "../message.mjs";
import { send as sendEmail } from "../digest.mjs";
import { readJson } from "../store.mjs";
import { INTEGRATIONS } from "./adapters.mjs";
import { listApprovals } from "./approvals.mjs";
import { readAudit } from "./audit.mjs";
import { AREAS, renderHtml } from "./intel-html.mjs";
import { AGENT_CAPS, ROLE_PERMS, getSettings } from "./permissions.mjs";
import { PF } from "./paths.mjs";
import { listThreads } from "./threads.mjs";
import { loadWorkflows } from "./workflows.mjs";

export function buildView(run) {
  const tasks = Object.values(run.tasks);
  const findings = run.findings ?? [];
  const approvals = listApprovals();
  const count = (...s) => tasks.filter((t) => s.includes(t.status)).length;
  const counts = { total: tasks.length, completed: count("completed"), inProgress: count("running", "pending"), failed: count("failed"), skipped: count("skipped"), cancelled: count("cancelled") };
  const pending = approvals.filter((a) => a.status === "pending");
  const attention = [
    ...tasks.filter((t) => t.status === "failed").map((t) => `The ${t.agent} agent failed: ${t.error}`),
    ...tasks.filter((t) => t.status === "skipped").map((t) => `The ${t.agent} agent did not run: ${t.error}`),
    ...tasks.filter((t) => t.status === "cancelled").map((t) => `The ${t.agent} task was cancelled`),
    ...findings.filter((f) => ["critical", "high"].includes(f.importance)).map((f) => `[${f.importance}] ${f.title} (${f.agent})`),
    ...(pending.length ? [`${pending.length} action(s) wait for your approval`] : [])
  ];
  const demo = [...new Set(findings.filter((f) => f.demo).map((f) => f.source))];
  return { run, tasks, findings, counts, approvals, pending, attention, demo, threads: listThreads(), workflows: Object.values(loadWorkflows()), history: readJson(PF.history, []), audit: readAudit(15), settings: getSettings(), integrations: INTEGRATIONS.map((i) => ({ name: i.name, status: i.status(), env: i.env })), roles: ROLE_PERMS, caps: AGENT_CAPS, delivery: "" };
}

const findingMd = (f) => `- **[${f.importance.toUpperCase()}] ${f.title}**${f.demo ? " (DEMO DATA)" : ""}: ${f.description}\n  - agent: ${f.agent}; source: ${f.source}; at: ${f.timestamp}; status: ${f.status}\n  - next: ${f.nextAction}\n  - why: ${f.why}; evidence: ${f.evidence.map((e) => `${e.ref} (${e.detail})`).join("; ")}`;
const list = (items) => (items.length ? items.map((i) => `- ${i}`).join("\n") : "- none");

export function renderMarkdown(v) {
  const c = v.counts;
  const area = ([title, agents]) => [`## ${title}`, v.findings.filter((f) => agents.includes(f.agent)).map(findingMd).join("\n") || "- nothing to report", ""];
  return [
    `# Morning intelligence report: ${v.run.id}`, "",
    `Objective: ${v.run.objective}`, `Run status: **${v.run.status}** (trigger: ${v.run.trigger}). Started ${v.run.startedAt}, ended ${v.run.endedAt ?? "not finished"}.`,
    v.demo.length ? `**Demo data:** findings from ${v.demo.join(", ")} come from built-in fictional samples, not from real accounts, markets, repositories or customers.` : "All findings come from connected sources.", "",
    `Tasks: ${c.completed} completed, ${c.inProgress} in progress, ${c.failed} failed, ${c.skipped} skipped, ${c.cancelled} cancelled (of ${c.total}). Findings: ${v.findings.length}. Pending approvals: ${v.pending.length}.`, "",
    "## What needs your attention first", list(v.attention), "",
    "## Pending approvals (nothing below has been done)",
    v.pending.length ? v.pending.map((a) => `- \`${a.id}\` ${a.kind} drafted by ${a.agent}: ${a.summary}. Approve with \`npm run platform -- approve ${a.id}\`.`).join("\n") : "- none", "",
    ...AREAS.flatMap(area),
    "## Execution", v.tasks.map((t) => `- ${t.id}: ${t.status}, ${t.attempts} attempt(s), ${t.durationMs ?? "n/a"} ms${t.error ? `, error: ${t.error}` : ""}${t.note ? `; ${t.note}` : ""}`).join("\n"), "",
    "## Honest notes",
    list([
      "Every finding was checked by the orchestrator before its task counted as complete; a task whose output failed validation is shown as failed and its findings are not included.",
      "Agents only suggest or draft. Nothing was approved, executed, sent, transferred, traded or cancelled by this run.",
      "Research items report what was published; they are not predictions or personal investment advice.",
      ...(v.delivery ? [v.delivery] : []), ...(v.run.notes ?? [])
    ]), ""
  ].join("\n");
}

export function renderDigest(v) {
  const top = v.attention.slice(0, 6);
  return [`Night Shift intelligence: ${v.counts.completed}/${v.counts.total} tasks done, ${v.counts.failed} failed, ${v.pending.length} approvals waiting${v.demo.length ? " (demo data)" : ""}.`, "Needs attention:", ...top.map((a) => `- ${a}`), "Full report: reports/morning-intelligence.html (on the machine that ran it). Nothing was executed without your approval."].join("\n");
}

/** Notifies only when something needs attention, and says exactly what happened. */
export async function deliverIntel(v) {
  if (!v.attention.length) return "Nothing needed attention, so no notification was sent.";
  const text = renderDigest(v);
  const chat = await sendChat(text);
  const email = await sendEmail({ subject: `Night Shift: ${v.attention.length} item(s) need attention`, body: text });
  const parts = [chat.line, email ? (email.ok ? `Email sent (${email.detail}).` : `Email NOT delivered (${email.detail}).`) : ""].filter(Boolean);
  return parts.length ? parts.join(" ") : "Written to disk only: Slack and email are not configured.";
}

export async function writeIntelReport(run) {
  const view = buildView(run);
  view.delivery = await deliverIntel(view);
  mkdirSync(dirname(PF.mdReport), { recursive: true });
  writeFileSync(PF.mdReport, renderMarkdown(view));
  writeFileSync(PF.htmlReport, renderHtml(view));
  writeFileSync(PF.textDigest, `${renderDigest(view)}\n${view.delivery}\n`);
  return { files: [PF.mdReport, PF.htmlReport, PF.textDigest], delivery: view.delivery, attention: view.attention.length };
}
