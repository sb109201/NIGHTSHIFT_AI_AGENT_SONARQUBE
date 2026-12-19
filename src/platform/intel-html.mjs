// Static HTML for the morning intelligence report: twelve anchored sections, inline CSS, no script, no network.
// It is a snapshot of saved state. Approving or activating anything is done with the CLI, never from this page.
import { esc } from "../dashboard.mjs";

export const AREAS = [
  ["Financial insights", ["finance", "subscriptions"]], ["Research updates", ["research"]], ["GitHub and engineering", ["engineering"]],
  ["Customer intelligence", ["customer"]], ["System health", ["monitoring"]], ["Connected findings", ["orchestrator"]]
];

const CSS = `
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#0f1419;color:#e6e9ee}
nav{position:sticky;top:0;background:#171d25;padding:8px 16px;display:flex;flex-wrap:wrap;gap:4px 14px;border-bottom:1px solid #2b3440}
nav a{color:#8ab4ff;text-decoration:none;font-size:13px}
main{max-width:1040px;margin:0 auto;padding:16px}
h1{font-size:22px;margin:8px 0}h2{font-size:17px;margin:28px 0 8px;border-bottom:1px solid #2b3440;padding-bottom:4px}
.banner,.alert,.ok{border-radius:6px;padding:8px 14px;margin:8px 0}.banner{background:#3b3216;border:1px solid #8a7326}
.alert{background:#3a1a1c;border:1px solid #9b3b40}.ok{background:#16301f;border:1px solid #2f7a45}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
.card{background:#171d25;border:1px solid #2b3440;border-radius:6px;padding:8px;text-align:center}.card b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse;background:#171d25}th,td{border:1px solid #2b3440;padding:5px 8px;text-align:left;vertical-align:top;font-size:13px}
.f{background:#171d25;border:1px solid #2b3440;border-left:4px solid #556;border-radius:6px;padding:8px 12px;margin:8px 0}
.imp-critical{border-left-color:#ff5d6c}.imp-high{border-left-color:#ff9f43}.imp-medium{border-left-color:#e6c84f}.imp-low{border-left-color:#5aa2ff}
.tag{display:inline-block;background:#2b3440;border-radius:10px;padding:0 8px;font-size:12px;margin-right:4px}.demo{background:#8a7326;color:#fff}
.meta{color:#97a3b3;font-size:12px}code,pre{font:12px ui-monospace,monospace}details{margin-top:4px}
`;

const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</table>`;
const list = (items) => `<ul>${items.map((i) => `<li>${i}</li>`).join("")}</ul>`;
const section = (id, title, body) => `<h2 id="${id}">${esc(title)}</h2>${body}`;

function finding(f) {
  return `<article class="f imp-${esc(f.importance)}"><b>${esc(f.title)}</b> <span class="tag">${esc(f.importance)}</span><span class="tag">${esc(f.agent)}</span><span class="tag">${esc(f.status)}</span>${f.demo ? '<span class="tag demo">DEMO DATA</span>' : ""}
<div>${esc(f.description)}</div><div><b>Next:</b> ${esc(f.nextAction)}</div><div class="meta">source ${esc(f.source)} · ${esc(f.timestamp)}</div>
<details><summary>Why, and the evidence</summary><div>${esc(f.why)}</div>${list(f.evidence.map((e) => `<code>${esc(e.ref)}</code> ${esc(e.detail)}`))}</details></article>`;
}

const findingsFor = (v, agents) => v.findings.filter((f) => agents.includes(f.agent)).map(finding).join("") || "<p>Nothing to report.</p>";

function overview(v) {
  const c = v.counts;
  const cards = [["Tasks completed", c.completed], ["In progress", c.inProgress], ["Failed", c.failed], ["Skipped", c.skipped], ["Findings", v.findings.length], ["High or critical", v.findings.filter((f) => ["critical", "high"].includes(f.importance)).length], ["Pending approvals", v.pending.length]];
  return `${v.demo.length ? `<div class="banner"><b>Demo data.</b> Findings from ${esc(v.demo.join(", "))} come from built-in fictional samples, not from real accounts, markets, repositories or customers.</div>` : ""}
${v.attention.length ? `<div class="alert"><b>Needs your attention first</b>${list(v.attention.map(esc))}</div>` : '<div class="ok">Nothing needs attention.</div>'}
<div class="cards">${cards.map(([n, x]) => `<div class="card"><b>${x}</b>${esc(n)}</div>`).join("")}</div>`;
}

const agentsTable = (v) => table(["Agent", "Status", "Attempts", "Duration", "Capabilities", "Note"], v.tasks.map((t) => [esc(t.agent), esc(t.status), t.attempts, `${esc(t.durationMs ?? "n/a")} ms`, esc((v.caps[t.agent] ?? []).join(", ")), esc(t.error ?? t.note ?? "")]));
const workflowsTable = (v) => (v.workflows.length ? table(["Id", "Status", "Objective", "Agents", "Schedule"], v.workflows.map((w) => [esc(w.id), esc(w.status), esc(w.objective), esc(w.agents.join(", ")), esc(JSON.stringify(w.schedule))])) : "<p>No saved workflow.</p>") + '<p class="meta">Build one with <code>npm run platform -- build "Every night, analyze my spending"</code>, then review and <code>activate</code> it.</p>';
const executionTables = (v) => table(["Task", "Status", "Started", "Ended", "Attempts"], v.tasks.map((t) => [esc(t.id), esc(t.status), esc(t.startedAt ?? ""), esc(t.endedAt ?? ""), t.attempts])) + "<h3>Run history</h3>" + table(["Run", "Status", "Trigger", "Findings"], v.history.slice(-8).map((h) => [esc(h.runId), esc(h.status), esc(h.trigger), h.findings])) + "<h3>Audit log (last 15)</h3>" + table(["At", "Actor", "Action"], v.audit.map((a) => [esc(a.at), esc(a.actor), esc(a.action)]));
const threadsHtml = (v) => (v.threads.length ? v.threads.map((t) => `<h3>${esc(t.topic)}</h3>${list(t.entries.map((e) => `${esc(e.publishedAt?.slice(0, 10))} ${esc(e.sentiment)}: ${esc(e.summary)}${e.connected.length ? ` <span class="meta">(connected to ${e.connected.length} earlier)</span>` : ""}`))}`).join("") : "<p>No research thread yet.</p>");
const approvalsHtml = (v) => `<p>Nothing below has been done. Decide from the CLI.</p>${v.pending.length ? table(["Id", "Kind", "Agent", "Drafted action", "Command"], v.pending.map((a) => [esc(a.id), esc(a.kind), esc(a.agent), esc(a.summary), `<code>npm run platform -- approve ${esc(a.id)}</code>`])) : "<p>No pending approval.</p>"}<h3>Decided</h3>${table(["Id", "Status", "By", "Action", "Result"], v.approvals.filter((a) => a.status !== "pending").map((a) => [esc(a.id), esc(a.status), esc(a.decidedBy ?? ""), esc(a.summary), esc(a.result?.note ?? "")]))}`;
const settingsHtml = (v) => table(["Role", "May"], Object.entries(v.roles).map(([r, p]) => [esc(r), esc(p.join(", "))])) + `<h3>Data grants (read-only)</h3>${list(Object.entries(v.settings.grants).map(([d, g]) => `${esc(d)}: ${esc(g.access)} by ${esc(g.by)}`).concat(Object.keys(v.settings.grants).length ? [] : ["none granted"]))}<h3>Agent capabilities (no agent can execute anything)</h3>${table(["Agent", "Capabilities"], Object.entries(v.caps).map(([a, c]) => [esc(a), esc(c.join(", "))]))}`;

export function renderHtml(v) {
  const nav = ["overview", "agents", "workflow", "execution", "financial", "research", "engineering", "customer", "reports", "approvals", "integrations", "settings"];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>NightShift morning intelligence ${esc(v.run.id)}</title><style>${CSS}</style></head>
<body><nav>${nav.map((n) => `<a href="#${n}">${n}</a>`).join("")}</nav><main>
<h1>NightShift morning intelligence</h1>
<p class="meta">Run <code>${esc(v.run.id)}</code> · ${esc(v.run.status)} · ${esc(v.run.trigger)} · ${esc(v.run.objective)}. Static snapshot of saved state; approve, activate or cancel from the CLI.</p>
${section("overview", "Overview", overview(v))}
${section("agents", "Agent workspace", agentsTable(v))}
${section("workflow", "Workflow builder", workflowsTable(v))}
${section("execution", "Overnight execution monitor", executionTables(v))}
${section("financial", "Financial intelligence", findingsFor(v, ["finance", "subscriptions"]))}
${section("research", "Research threads", threadsHtml(v) + findingsFor(v, ["research"]))}
${section("engineering", "GitHub and engineering operations", findingsFor(v, ["engineering"]) + "<h3>System health</h3>" + findingsFor(v, ["monitoring"]))}
${section("customer", "Customer intelligence", findingsFor(v, ["customer"]) + "<h3>Connected findings</h3>" + findingsFor(v, ["orchestrator"]))}
${section("reports", "Morning reports", `<p>${esc(v.delivery)}</p>${list(["reports/morning-intelligence.md", "reports/morning-intelligence.txt", "reports/morning-dashboard.html (the SonarQube crew)"].map(esc))}`)}
${section("approvals", "Approval center", approvalsHtml(v))}
${section("integrations", "Integrations", table(["Integration", "Status", "Configured by"], v.integrations.map((i) => [esc(i.name), esc(i.status), esc(i.env)])))}
${section("settings", "Settings and permissions", settingsHtml(v))}
</main></body></html>
`;
}
