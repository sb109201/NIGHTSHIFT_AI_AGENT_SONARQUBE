// One-page HTML dashboard. Static file: inline CSS, no script, no network, opens straight from a file path.
// Order: what went wrong and what needs a human first, then the numbers, the issue table, stops, honest notes.
import { STATUS_LABEL } from "./report-data.mjs";

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const CSS = `
body{font:15px/1.5 system-ui,sans-serif;margin:0;background:#f5f6f8;color:#1c2024}
main{max-width:960px;margin:0 auto;padding:20px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;margin:24px 0 8px}
.meta{color:#555}.badge{display:inline-block;padding:1px 8px;border-radius:10px;font-size:13px;background:#dde1e6}
.alert{background:#fdecec;border:1px solid #e5a3a3;border-radius:6px;padding:8px 16px}
.ok{background:#eaf6ee;border:1px solid #9fcfae;border-radius:6px;padding:8px 16px}
.warn{background:#fff6e0;border:1px solid #e3c36b;border-radius:6px;padding:8px 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px}
.card{background:#fff;border:1px solid #d7dbe0;border-radius:6px;padding:8px;text-align:center}
.card b{display:block;font-size:22px}
table{width:100%;border-collapse:collapse;background:#fff}
th,td{border:1px solid #d7dbe0;padding:6px 8px;text-align:left;vertical-align:top;font-size:14px}
.s-failed,.s-started{background:#fdecec}.s-needs_human,.s-edited_pending_gate{background:#fff6e0}.s-fixed{background:#eaf6ee}
code,pre{font:12px ui-monospace,monospace}pre{white-space:pre-wrap;margin:4px 0 0}
`;

const list = (items, render = esc) => `<ul>${items.map((i) => `<li>${render(i)}</li>`).join("")}</ul>`;

function attention(model) {
  if (model.problems.length) return `<div class="alert"><h2>Went wrong or needs a human (${model.problems.length})</h2>${list(model.problems)}</div>`;
  return `<div class="ok"><h2>Went wrong or needs a human</h2><p>Nothing is recorded in the state files.</p></div>`;
}

function modeBanner(model) {
  const parts = [];
  if (model.nothingEdited) parts.push("Dry run: nothing in this repository was edited.");
  if (model.source === "local") parts.push("These are local demo issues, not a real SonarQube scan.");
  return parts.length ? `<div class="warn">${list(parts)}</div>` : "";
}

function counts(model) {
  const c = model.counts;
  const cards = [
    ["Found", c.found], ["Picked", c.picked], ["Fixed (gate OK)", c.fixed], ["Failed", c.failed],
    ["Pending gate", c.pending], ["Needs a human", c.needsHuman], ["Dry-run only", c.dryRun]
  ];
  const merge = `<div class="card"><b>${model.merge.ready ? "yes" : "no"}</b>Merge-ready</div>`;
  return `<div class="grid">${cards.map(([name, n]) => `<div class="card"><b>${n}</b>${name}</div>`).join("")}${merge}</div>
<p class="meta">Gate: ${esc(model.merge.gate ?? "n/a")}. ${esc(model.merge.note)}${model.merge.known ? " (from state/merge-ready.json)" : ""}</p>`;
}

function attemptRow(a) {
  const output = a.output ? `<pre>${esc(a.output)}</pre>` : "";
  return `<tr class="s-${a.status}"><td><code>${esc(a.key)}</code></td><td>${esc(a.rule)}</td><td><code>${esc(a.where)}</code></td><td>${esc(STATUS_LABEL[a.status])}</td><td>${esc(a.note)}${output}</td></tr>`;
}

function issueTable(model) {
  if (!model.attempts.length) return "<p>No issue was attempted this shift.</p>";
  return `<table><tr><th>Issue</th><th>Rule</th><th>File:line</th><th>Status</th><th>Note</th></tr>${model.attempts.map(attemptRow).join("")}</table>`;
}

export function renderDashboard(model) {
  const times = [model.shift.startedAt && `started ${model.shift.startedAt}`, model.shift.endedAt && `ended ${model.shift.endedAt}`].filter(Boolean).join(", ");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body><main>
<h1>Night Shift morning dashboard</h1>
<p class="meta">Shift <code>${esc(model.shift.id)}</code> <span class="badge">${esc(model.mode.label)}</span> <span class="badge">source: ${esc(model.source)}</span> ${esc(times)}</p>
${attention(model)}
${modeBanner(model)}
<h2>Counts</h2>${counts(model)}
<h2>Attempted issues (problems first)</h2>${issueTable(model)}
<h2>Stops and resumes</h2>${model.timeline.length ? list(model.timeline, (t) => `${esc(t.at)}: ${esc(t.text)}`) : "<p>none recorded</p>"}
<h2>Honest notes</h2>${list(model.notes)}
<p class="meta">Built from state/*.json only. ${esc(model.delivery)}</p>
</main></body></html>
`;
}
