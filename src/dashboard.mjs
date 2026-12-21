// Morning dashboard: one HTML file with a page for each part of the last shift. Inline CSS and script, no network.
// Counts and issue rows come from the report model and state/*.json. Nothing here re-scans SonarQube.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, ROOT } from "./config.mjs";
import { gitBranch, githubBase } from "./digest.mjs";
import { STATUS_LABEL, clean } from "./report-data.mjs";
import { readJson } from "./store.mjs";

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const CSS = `
:root{--ink:#f4f0e8;--muted:#a9a296;--line:#ffffff1f;--card:#12141b;--bg:#08090d;--rail:#0d0f14;--bad:#ff7a86;--warn:#ffc857;--ok:#5ee0a8;--accent:#8ea2ff}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--ink)}
body{font-family:"Avenir Next","Segoe UI",ui-sans-serif,system-ui,sans-serif;font-size:15px;line-height:1.45}
a{color:inherit}
button,input{font-family:inherit;font-size:inherit}
.app{display:grid;grid-template-columns:220px 1fr;min-height:100vh}
.rail{background:var(--rail);border-right:1px solid var(--line);padding:22px 14px;position:sticky;top:0;height:100vh}
.brand{display:block;margin:0 8px 18px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--muted);font-weight:700;text-decoration:none}
.rail a{display:block;color:var(--ink);text-decoration:none;padding:9px 10px;border-radius:10px;margin:2px 0}
.rail a:hover,.rail a:focus,.rail a[aria-current="page"]{background:#ffffff10}
.rail a[aria-current="page"]{outline:1px solid #8ea2ff66}
.rail .links{margin-top:22px;padding-top:14px;border-top:1px solid var(--line)}
.rail .links a{color:var(--muted);font-size:13px}
.main{padding:22px 24px 40px;min-width:0}
.page{display:none}
.page.on{display:block}
.top{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;flex-wrap:wrap}
.eyebrow{margin:0;color:var(--muted);letter-spacing:.14em;text-transform:uppercase;font-size:11px;font-weight:700}
h1{margin:6px 0 0;font-size:clamp(28px,4vw,40px);letter-spacing:-.04em;line-height:1}
.lead{margin:10px 0 0;color:var(--muted);max-width:62ch}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.chip{border:1px solid var(--line);border-radius:999px;padding:4px 10px;font-size:12px;background:#ffffff0a;text-decoration:none}
.chip:hover,.chip:focus{border-color:#8ea2ff88}
.chip.warn{border-color:#ffc85755;color:#ffe3a3}
.chip.bad{border-color:#ff7a8655;color:#ffd0d4}
.chip.ok{border-color:#5ee0a855;color:#c9ffe6}
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:18px}
.kpi{display:block;text-align:left;text-decoration:none;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px;color:var(--ink)}
.kpi:hover,.kpi:focus{border-color:#8ea2ff88}
.kpi b{display:block;font-size:30px;letter-spacing:-.04em;line-height:1;font-variant-numeric:tabular-nums}
.kpi span{display:block;margin-top:8px;color:var(--muted);font-size:11px;letter-spacing:.08em;text-transform:uppercase}
.kpi.hot{border-color:#ffc85766}
.kpi.hot b{color:var(--warn)}
.split{display:grid;grid-template-columns:1.4fr .8fr;gap:12px;margin-top:12px}
.panel{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px}
.panel h2,section>h2{margin:0 0 12px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)}
a.panel{display:block;text-decoration:none;color:inherit}
a.panel:hover,a.panel:focus{border-color:#8ea2ff88}
section{margin-top:18px}
.alert{border-color:#ff7a8640}
.issue{display:block;padding:12px 0;border-top:1px solid var(--line);text-decoration:none;color:inherit}
.issue:first-of-type{border-top:0;padding-top:0}
.issue:hover .rule,.issue:focus .rule{color:var(--accent)}
.kicker{margin:0;color:var(--warn);font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:700}
.rule{margin:4px 0 0;font-size:18px;letter-spacing:-.03em}
.where,.note,.quiet{margin:2px 0 0;color:var(--muted)}
.where{color:var(--ink)}
.gate strong{display:block;font-size:34px;letter-spacing:-.04em;margin-top:8px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}
.toolbar input{flex:1;min-width:180px;background:#0c0e13;border:1px solid var(--line);border-radius:10px;color:var(--ink);padding:8px 10px}
.filters{display:flex;gap:6px;flex-wrap:wrap}
.filters a{background:#ffffff0a;border:1px solid var(--line);color:var(--ink);border-radius:999px;padding:6px 10px;text-decoration:none}
.filters a[aria-current="page"]{background:#8ea2ff22;border-color:#8ea2ff88}
.cards{display:grid;gap:8px}
.card{display:block;text-decoration:none;color:inherit;border:1px solid var(--line);border-radius:14px;padding:12px;background:#0c0e13}
.card:hover,.card:focus{border-color:#8ea2ff88}
.card .meta{margin:6px 0 0;color:var(--muted);font-size:13px}
.status{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.status.needs_human,.status.edited_pending_gate,.status.picked{color:var(--warn)}
.status.failed,.status.started{color:var(--bad)}
.status.fixed{color:var(--ok)}
.steps{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.step{display:block;text-decoration:none;color:inherit;border:1px solid var(--line);border-radius:12px;padding:10px;background:#0c0e13}
.step:hover,.step:focus{border-color:#8ea2ff88}
.step b{display:block;text-transform:capitalize}
.step span{color:var(--muted);font-size:12px}
.step.done{border-color:#5ee0a855}
ol{margin:0;padding:0;list-style:none;display:grid;gap:8px}
.event{display:grid;grid-template-columns:64px 1fr;gap:10px;text-decoration:none;color:inherit;border:1px solid var(--line);border-radius:12px;padding:10px}
.event:hover,.event:focus{border-color:#8ea2ff88}
.event time{color:var(--muted);font-variant-numeric:tabular-nums}
.notes{margin:0;padding:0;list-style:none;display:grid;gap:8px}
.notes a,.notes span.note-line{display:block;color:var(--muted);text-decoration:none;border:1px solid var(--line);border-radius:12px;padding:10px 12px}
.notes a:hover,.notes a:focus{border-color:#8ea2ff88;color:var(--ink)}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.actions a{border:1px solid var(--line);border-radius:999px;padding:7px 12px;text-decoration:none;background:#ffffff0a}
.actions a:hover,.actions a:focus{border-color:#8ea2ff88}
.facts{margin:0;display:grid;gap:8px}
.facts div{display:grid;grid-template-columns:140px 1fr;gap:10px}
.facts dt{color:var(--muted)}
.facts dd{margin:0}
.foot{margin-top:18px;color:#8b857b;font-size:12px}
.hidden{display:none}
@media (max-width:900px){
  .app{grid-template-columns:1fr}
  .rail{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);display:flex;gap:6px;overflow:auto;padding:12px}
  .brand{display:none}
  .rail .links{display:flex;gap:6px;margin:0;padding:0;border:0}
  .rail a{white-space:nowrap;background:#ffffff0a}
  .kpis,.split,.steps{grid-template-columns:1fr 1fr}
  .facts div{grid-template-columns:1fr}
  .main{padding:16px}
}
`;

const SCRIPT = `
const pages = [...document.querySelectorAll(".page")];
const search = document.querySelector("#issue-search");
function parse() {
  const raw = decodeURIComponent((location.hash || "#overview").slice(1));
  const cut = raw.indexOf("/");
  return cut < 0 ? { page: raw || "overview", arg: "" } : { page: raw.slice(0, cut), arg: raw.slice(cut + 1) };
}
function applyIssues(filter) {
  const q = (search?.value || "").trim().toLowerCase();
  let shown = 0;
  for (const card of document.querySelectorAll("#issues .card")) {
    const status = card.dataset.status || "";
    const attention = card.dataset.attention === "1";
    const hay = card.dataset.search || "";
    const ok = (filter === "all" || status === filter || (filter === "attention" && attention)) && (!q || hay.includes(q));
    card.classList.toggle("hidden", !ok);
    if (ok) shown += 1;
  }
  const empty = document.querySelector("#issue-empty");
  if (empty) empty.classList.toggle("hidden", shown !== 0);
  for (const link of document.querySelectorAll(".filters a")) {
    const current = (link.getAttribute("href") || "") === (filter === "all" ? "#issues" : "#issues/" + filter);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
function route() {
  const { page, arg } = parse();
  let id = page;
  if (page === "issues") id = "issues";
  if (page === "issue") id = "issue-" + arg;
  if (page === "pipeline" && arg) id = "step-" + arg;
  if (page === "timeline" && arg) id = "moment-" + arg;
  const target = document.getElementById(id) || document.getElementById("missing");
  for (const item of pages) item.classList.toggle("on", item === target);
  const nav = page === "issue" ? "issues" : page === "pipeline" ? "pipeline" : page === "timeline" ? "timeline" : page;
  for (const link of document.querySelectorAll(".rail > a")) {
    const href = (link.getAttribute("href") || "").slice(1);
    if (href === nav) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (page === "issues") applyIssues(arg || "all");
  window.scrollTo(0, 0);
}
search?.addEventListener("input", () => {
  const { page, arg } = parse();
  if (page === "issues") applyIssues(arg || "all");
});
window.addEventListener("hashchange", route);
route();
`;

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const STEPS = ["input", "scan", "plan", "fix", "report", "final"];

function sourceLabel(source) {
  if (String(source ?? "").startsWith("sonarqube")) return "SonarQube Cloud";
  if (source === "local") return "Local demo list";
  if (!source || source === "none") return "Source not recorded";
  return String(source);
}

function stamp(iso) {
  const text = String(iso ?? "");
  if (text.length < 16) return text || "not recorded";
  return `${text.slice(0, 10)} ${text.slice(11, 16)} UTC`;
}

function clock(iso) {
  const text = String(iso ?? "");
  return text.length >= 16 ? text.slice(11, 16) : text;
}

function duration(start, end) {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return "duration not recorded";
  if (ms < 1000) return "under a second";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function headline(model) {
  const c = model.counts;
  if (c.failed) return c.failed === 1 ? "1 fix failed" : `${c.failed} fixes failed`;
  if (c.interrupted) return c.interrupted === 1 ? "1 issue was interrupted" : `${c.interrupted} issues were interrupted`;
  if (c.needsHuman) return c.needsHuman === 1 ? "1 issue needs a person" : `${c.needsHuman} issues need a person`;
  if (c.pending) return `${plural(c.pending, "issue")} waiting on the quality gate`;
  if (model.merge.ready) return "The gate passed";
  if (model.nothingEdited) return "Dry run. Nothing was edited.";
  return "The night is on record";
}

function property(text, name) {
  const prefix = `${name}=`;
  for (const raw of text.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return "";
}

function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

function sonarProject() {
  try {
    const text = readFileSync(join(ROOT, "sonar-project.properties"), "utf8");
    const key = property(text, "sonar.projectKey");
    const host = stripTrailingSlashes(property(text, "sonar.host.url") || "https://sonarcloud.io");
    return key ? { key, host } : null;
  } catch {
    return null;
  }
}

function linksFor(model) {
  const sonar = String(model.source ?? "").startsWith("sonarqube") ? sonarProject() : null;
  const base = githubBase();
  const branch = gitBranch();
  return {
    project: sonar ? `${sonar.host}/project/issues?id=${encodeURIComponent(sonar.key)}` : "",
    issue: (key) => (sonar && key ? `${sonar.host}/project/issues?id=${encodeURIComponent(sonar.key)}&open=${encodeURIComponent(key)}` : ""),
    file: (where) => {
      if (!base || !branch || !where || where === "location not recorded" || where === "unknown location") return "";
      const cut = String(where).lastIndexOf(":");
      if (cut < 1) return "";
      const file = where.slice(0, cut);
      const line = where.slice(cut + 1);
      return `${base}/blob/${encodeURIComponent(branch)}/${file.split("/").map(encodeURIComponent).join("/")}#L${encodeURIComponent(line)}`;
    }
  };
}

function boardRows(model) {
  const scan = readJson(FILES.issues, { issues: [] });
  const plan = readJson(FILES.plan, { picked: [], skipped: [] });
  const skipped = new Map((plan.skipped ?? []).map((item) => [item.key, item]));
  const picked = new Set((plan.picked ?? []).map((item) => item.key ?? item));
  const attempts = new Map(model.attempts.map((item) => [item.key, item]));
  const human = new Map(model.needsHuman.map((item) => [item.key, item]));
  const seen = new Set();
  const rows = [];
  for (const issue of scan.issues ?? []) {
    seen.add(issue.key);
    const attempt = attempts.get(issue.key);
    const skip = skipped.get(issue.key);
    const status = attempt?.status ?? (human.has(issue.key) ? "needs_human" : picked.has(issue.key) ? "picked" : "found");
    rows.push({
      key: issue.key,
      rule: issue.rule ?? attempt?.rule ?? "rule not recorded",
      where: issue.file ? `${issue.file}:${issue.line ?? "?"}` : attempt?.where ?? "location not recorded",
      severity: issue.severity ?? "not recorded",
      type: issue.type ?? "not recorded",
      message: clean(issue.message ?? ""),
      status,
      note: clean(attempt?.note ?? skip?.reason ?? human.get(issue.key)?.reason ?? "Found by the scan. No fix attempt is recorded."),
      output: attempt?.output ?? ""
    });
  }
  for (const attempt of model.attempts) {
    if (seen.has(attempt.key)) continue;
    rows.push({
      key: attempt.key,
      rule: attempt.rule,
      where: attempt.where,
      severity: "not recorded",
      type: "not recorded",
      message: "",
      status: attempt.status,
      note: attempt.note,
      output: attempt.output
    });
  }
  return rows;
}

function issueHref(key) {
  return `#issue/${encodeURIComponent(key)}`;
}

function issueCard(row) {
  const label = STATUS_LABEL[row.status] ?? row.status;
  const attention = ["failed", "started", "edited_pending_gate", "needs_human"].includes(row.status) ? "1" : "0";
  const search = [row.rule, row.where, row.key, row.severity, row.type, row.note, label].join(" ").toLowerCase();
  return `<a class="card" href="${issueHref(row.key)}" data-status="${esc(row.status)}" data-attention="${attention}" data-search="${esc(search)}"><span class="status ${esc(row.status)}">${esc(label)}</span><p class="rule">${esc(row.rule)}</p><p class="meta">${esc(row.severity)} · ${esc(row.where)}</p><p class="note">${esc(row.note)}</p></a>`;
}

function attention(model, rows) {
  const items = rows.filter((row) => ["failed", "started", "edited_pending_gate", "needs_human"].includes(row.status));
  if (!items.length && !model.problems.length) {
    return `<section class="panel"><h2>Attention</h2><p class="quiet">Nothing is recorded in the state files.</p></section>`;
  }
  const cards = items.map((row) => `<a class="issue" href="${issueHref(row.key)}"><p class="kicker">${esc(STATUS_LABEL[row.status] ?? row.status)}</p><p class="rule">${esc(row.rule)}</p><p class="where">${esc(row.where)}</p><p class="note">${esc(row.note)}</p></a>`).join("");
  const extra = model.problems.filter((problem) => !items.some((row) => problem.includes(row.key))).map((problem) => `<a class="issue" href="#notes"><p class="kicker">Also recorded</p><p class="note">${esc(problem)}</p></a>`).join("");
  return `<section class="panel alert"><h2>Attention</h2>${cards}${extra}</section>`;
}

function filters() {
  const items = [["all", "All"], ["attention", "Attention"], ["needs_human", "Needs a person"], ["failed", "Failed"], ["fixed", "Fixed"], ["picked", "Picked"], ["edited_pending_gate", "Pending gate"], ["dry_run", "Dry-run only"], ["started", "Interrupted"]];
  return items.map(([id, label]) => `<a href="${id === "all" ? "#issues" : `#issues/${id}`}">${label}</a>`).join("");
}

function stepFacts(step, model, rows) {
  const shift = readJson(FILES.shift, {});
  const scan = readJson(FILES.issues, { issues: [] });
  const plan = readJson(FILES.plan, { picked: [], skipped: [] });
  const done = (shift.completedSteps ?? []).includes(step);
  const status = done ? "completed" : "not recorded";
  if (step === "input") {
    return {
      status,
      lines: [`Shift ${shift.runId ?? "id not recorded"}.`, `Started ${stamp(shift.startedAt)}.`, model.mode.live ? "Mode recorded as live." : "Mode recorded as dry run."],
      actions: [["#timeline", "Open the timeline"], ["#overview", "Back to overview"]]
    };
  }
  if (step === "scan") {
    return {
      status,
      lines: [`${plural(scan.issues?.length ?? 0, "issue")} recorded.`, `Source: ${sourceLabel(scan.source)}.`, scan.note ? clean(scan.note) : "No scan note is recorded."],
      actions: [["#issues", "Open the issues"], ["#pipeline", "Back to pipeline"]]
    };
  }
  if (step === "plan") {
    const skipped = (plan.skipped ?? []).map((item) => `${item.rule ?? item.key}: ${clean(item.reason ?? "reason not recorded")}`);
    return {
      status,
      lines: [`Picked ${plan.picked?.length ?? 0}. Skipped ${plan.skipped?.length ?? 0}.`, ...(skipped.length ? skipped : ["No skip reason is recorded."])],
      actions: [["#attention", "Open attention"], ["#issues", "Open the issues"], ["#pipeline", "Back to pipeline"]]
    };
  }
  if (step === "fix") {
    const lines = model.nothingEdited
      ? ["Dry run: nothing in this repository was edited.", "No fix attempt is recorded in the state files."]
      : rows.filter((row) => row.status !== "found" && row.status !== "needs_human" && row.status !== "picked").map((row) => `${row.rule} at ${row.where}: ${STATUS_LABEL[row.status] ?? row.status}`);
    return {
      status,
      lines: lines.length ? lines : ["No fix attempt is recorded in the state files."],
      actions: [["#issues", "Open the issues"], ["#gate", "Open the quality gate"], ["#pipeline", "Back to pipeline"]]
    };
  }
  if (step === "report") {
    return {
      status,
      lines: ["The report step writes the morning files from the saved state.", model.delivery || "No delivery line is recorded on this snapshot."],
      actions: [["morning-report.md", "Markdown report"], ["morning-digest.txt", "Digest"], ["morning-comic.html", "Night recap"], ["#notes", "Open the notes"], ["#pipeline", "Back to pipeline"]]
    };
  }
  return {
    status,
    lines: [`Shift status: ${shift.status ?? "not recorded"}.`, `Last result: ${shift.lastStatus ?? "not recorded"}.`, `Ended ${stamp(shift.endedAt)}.`],
    actions: [["#overview", "Back to overview"], ["#pipeline", "Back to pipeline"]]
  };
}

function pipeline(model, rows) {
  const shift = readJson(FILES.shift, {});
  const done = new Set(shift.completedSteps ?? []);
  const steps = `<div class="steps">${STEPS.map((step) => `<a class="step${done.has(step) ? " done" : ""}" href="#pipeline/${step}"><b>${esc(step)}</b><span>${done.has(step) ? "completed" : "not recorded"}</span></a>`).join("")}</div>`;
  const details = STEPS.map((step) => {
    const fact = stepFacts(step, model, rows);
    return `<section class="page panel" id="step-${step}"><p class="eyebrow">Pipeline</p><h1>${esc(step)}</h1><p class="lead">${esc(fact.status)}. These lines come from the saved state files.</p><ul class="notes">${fact.lines.map((line) => `<li><span class="note-line">${esc(line)}</span></li>`).join("")}</ul><div class="actions">${fact.actions.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</div></section>`;
  }).join("");
  return { steps, details, status: `Shift status: ${shift.status ?? "not recorded"}. Last result: ${shift.lastStatus ?? "not recorded"}.` };
}

function reportLinks() {
  const items = [
    ["morning-comic.html", "Night recap"],
    ["morning-report.md", "Markdown report"],
    ["morning-digest.txt", "Digest"],
    ["morning-voice.txt", "Voice script"]
  ];
  if (existsSync(FILES.message)) items.push(["morning-message.txt", "Chat message"]);
  if (existsSync(FILES.voice)) items.push(["morning-voice.m4a", "Voice audio"]);
  return items;
}

function noteHref(note) {
  if (note.startsWith("Dry run:")) return "#pipeline/fix";
  if (note.startsWith("A fix is merge-ready") || note.startsWith("Nothing is auto-merged") || note.startsWith("Tirion exiting")) return "#gate";
  if (note.startsWith("Voice note")) return existsSync(FILES.voice) ? "morning-voice.m4a" : "morning-voice.txt";
  if (note.startsWith("Comic recap")) return "morning-comic.html";
  if (note.startsWith("Chat message")) return existsSync(FILES.message) ? "morning-message.txt" : "#notes";
  if (note.startsWith("This report only states")) return "#overview";
  return "";
}

function issuePages(rows, links) {
  if (!rows.length) return `<section class="page panel" id="issue-missing"><h1>Issue</h1><p class="quiet">No issues are recorded in the scan.</p><div class="actions"><a href="#issues">Back to issues</a></div></section>`;
  return rows.map((row) => {
    const label = STATUS_LABEL[row.status] ?? row.status;
    const sonar = links.issue(row.key);
    const file = links.file(row.where);
    const actions = [
      sonar ? `<a href="${esc(sonar)}">Open in SonarQube</a>` : "",
      file ? `<a href="${esc(file)}">Open the file on GitHub</a>` : "",
      `<a href="#issues">Back to issues</a>`,
      ["failed", "started", "edited_pending_gate", "needs_human"].includes(row.status) ? `<a href="#attention">Back to attention</a>` : ""
    ].filter(Boolean).join("");
    return `<section class="page panel" id="issue-${esc(row.key)}"><p class="eyebrow">Issue</p><h1>${esc(row.rule)}</h1><p class="lead">${esc(label)}. This page shows the saved note. It does not re-scan SonarQube.</p><dl class="facts"><div><dt>Status</dt><dd>${esc(label)}</dd></div><div><dt>File</dt><dd>${esc(row.where)}</dd></div><div><dt>Severity</dt><dd>${esc(row.severity)}</dd></div><div><dt>Type</dt><dd>${esc(row.type)}</dd></div><div><dt>Rule message</dt><dd>${esc(row.message || "not recorded")}</dd></div><div><dt>Saved note</dt><dd>${esc(row.note)}</dd></div>${row.output ? `<div><dt>Recorded output</dt><dd>${esc(row.output)}</dd></div>` : ""}<div><dt>Issue key</dt><dd>${esc(row.key)}</dd></div></dl><div class="actions">${actions}</div></section>`;
  }).join("");
}

export function renderDashboard(model) {
  const rows = boardRows(model);
  const links = linksFor(model);
  const flow = pipeline(model, rows);
  const reports = reportLinks();
  const c = model.counts;
  const kpis = [
    ["#issues", "Found", c.found, false],
    ["#issues/picked", "Picked", c.picked, false],
    ["#issues/fixed", "Fixed, gate OK", c.fixed, false],
    ["#issues/failed", "Failed", c.failed, c.failed > 0],
    ["#attention", "Needs a person", c.needsHuman, c.needsHuman > 0],
    ["#issues/edited_pending_gate", "Pending gate", c.pending, c.pending > 0],
    ["#issues/dry_run", "Dry-run only", c.dryRun, false],
    ["#issues/started", "Interrupted", c.interrupted, c.interrupted > 0]
  ];
  const sourceHref = links.project || "#issues";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift dashboard ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body><div class="app">
<nav class="rail" aria-label="Dashboard">
<a class="brand" href="#overview">Night Shift</a>
<a href="#overview">Overview</a>
<a href="#attention">Attention</a>
<a href="#issues">Issues</a>
<a href="#gate">Quality gate</a>
<a href="#pipeline">Pipeline</a>
<a href="#timeline">Timeline</a>
<a href="#notes">Notes</a>
<div class="links">${reports.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}</div>
</nav>
<main class="main">
<section class="page" id="overview">
<div class="top"><div>
<p class="eyebrow">Morning dashboard · last shift snapshot</p>
<h1>${esc(headline(model))}</h1>
<p class="lead">${model.nothingEdited ? "Dry run: nothing in this repository was edited. " : ""}${model.source === "local" ? "Local demo issues, not a real SonarQube scan. " : ""}This page does not re-scan SonarQube. Nothing is auto-merged.</p>
<div class="chips">
<a class="chip ${model.mode.live ? "" : "warn"}" href="#notes">${esc(model.mode.label)}</a>
<a class="chip ${model.source === "local" ? "warn" : ""}" href="${esc(sourceHref)}">${esc(sourceLabel(model.source))}</a>
<a class="chip" href="#timeline">${esc(stamp(model.shift.startedAt))}</a>
<a class="chip" href="#pipeline">${esc(duration(model.shift.startedAt, model.shift.endedAt))}</a>
<a class="chip ${model.merge.ready ? "ok" : "bad"}" href="#gate">${model.merge.ready ? "Merge-ready" : "Not merge-ready"}</a>
</div></div></div>
<div class="kpis">${kpis.map(([href, label, value, hot]) => `<a class="kpi${hot ? " hot" : ""}" href="${href}"><b>${esc(value)}</b><span>${esc(label)}</span></a>`).join("")}</div>
<div class="split">
${attention(model, rows)}
<a class="panel gate" href="#gate"><h2>Quality gate</h2><p class="quiet">${esc(model.merge.gate ?? "n/a")}</p><strong>${model.merge.ready ? "Ready" : "Not ready"}</strong><p class="note">${esc(model.merge.note)}</p></a>
</div>
</section>
<section class="page" id="attention">
<p class="eyebrow">Attention</p><h1>What needs a decision</h1>
${attention(model, rows)}
</section>
<section class="page panel" id="issues">
<p class="eyebrow">Issues</p><h1>Saved scan</h1>
${rows.length ? `<div class="toolbar"><input id="issue-search" type="search" placeholder="Search rule, file, or note" aria-label="Search issues"><div class="filters">${filters()}</div></div><div class="cards">${rows.map(issueCard).join("")}</div><p class="quiet hidden" id="issue-empty">No issues match this filter.</p>` : `<p class="quiet">No issues are recorded in the scan.</p>`}
</section>
${issuePages(rows, links)}
<section class="page" id="gate">
<p class="eyebrow">Quality gate</p><h1>${model.merge.ready ? "Merge-ready" : "Not merge-ready"}</h1>
<section class="panel gate"><h2>Recorded result</h2><p class="quiet">${esc(model.merge.gate ?? "n/a")}</p><strong>${model.merge.ready ? "Ready" : "Not ready"}</strong><p class="note">${esc(model.merge.note)}</p></section>
<p class="lead">A fix is merge-ready only when Tirion edited the file, the SonarQube quality gate is OK, and the issue is no longer open. This page does not re-scan SonarQube. Nothing is auto-merged.</p>
<div class="actions">${links.project ? `<a href="${esc(links.project)}">Open the project on SonarQube</a>` : ""}<a href="#notes">Open the notes</a><a href="#overview">Back to overview</a></div>
</section>
<section class="page panel" id="pipeline">
<p class="eyebrow">Pipeline</p><h1>Workflow steps</h1>
${flow.steps}<p class="quiet">${esc(flow.status)}</p>
</section>
${flow.details}
<section class="page panel" id="timeline">
<p class="eyebrow">Timeline</p><h1>Stops and resumes</h1>
${model.timeline.length ? `<ol>${model.timeline.map((item, index) => `<li><a class="event" href="#timeline/${index}"><time>${esc(clock(item.at))}</time><span>${esc(item.text)}</span></a></li>`).join("")}</ol>` : `<p class="quiet">None recorded.</p>`}
</section>
${model.timeline.map((item, index) => `<section class="page panel" id="moment-${index}"><p class="eyebrow">Timeline</p><h1>${esc(clock(item.at))}</h1><p class="lead">${esc(item.text)}</p><p class="quiet">${esc(item.at)}</p><div class="actions"><a href="#timeline">Back to timeline</a></div></section>`).join("")}
<section class="page panel" id="notes">
<p class="eyebrow">Notes</p><h1>How to read this</h1>
<ul class="notes">${model.notes.map((note) => {
    const href = noteHref(note);
    return `<li>${href ? `<a href="${esc(href)}">${esc(note)}</a>` : `<span class="note-line">${esc(note)}</span>`}</li>`;
  }).join("")}</ul>
<div class="actions">${reports.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}</div>
</section>
<section class="page panel" id="missing"><h1>Page not recorded</h1><p class="quiet">That dashboard page is not in this snapshot.</p><div class="actions"><a href="#overview">Back to overview</a></div></section>
<p class="foot">Built from the last shift state files only. ${esc(model.delivery ?? "")}</p>
</main></div>
<script>${SCRIPT}</script>
</body></html>
`;
}
