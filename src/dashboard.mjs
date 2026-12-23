// Morning dashboard: one HTML file with a page for each part of the last shift. Inline CSS and script, no network.
// Counts and issue rows come from the report model and state/*.json. Nothing here re-scans SonarQube.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DIRS, FILES, ROOT } from "./config.mjs";
import { gitBranch, githubBase } from "./digest.mjs";
import { STATUS_LABEL, clean } from "./report-data.mjs";
import { readJson } from "./store.mjs";

export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const CSS = `
:root{--ink:#f3f1ea;--muted:#b7b3c7;--line:#ffffff18;--gold:#e0b84a;--cyan:#5ee7ff;--ok:#3dcc7a;--warn:#f0c14a;--bad:#ff7a86;--night:#07060d}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;background:var(--night);color:var(--ink)}
body{font-family:"Avenir Next","Segoe UI",ui-sans-serif,system-ui,sans-serif;font-size:16px;line-height:1.45;background-image:radial-gradient(1px 1px at 12% 18%,#fff8 0,transparent 100%),radial-gradient(1px 1px at 78% 12%,#fff6 0,transparent 100%),radial-gradient(1px 1px at 64% 72%,#fff5 0,transparent 100%),radial-gradient(1.5px 1.5px at 30% 80%,#fff4 0,transparent 100%),radial-gradient(1px 1px at 88% 46%,#fff7 0,transparent 100%),linear-gradient(180deg,#12081c,#07060d 42%,#05040a)}
a{color:inherit}
button,input{font-family:inherit;font-size:inherit}
.app{max-width:760px;margin:0 auto;padding:22px 16px 48px}
.nav{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 16px}
.nav a{font:650 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.04em;text-decoration:none;color:#d9d4ea;border:1px solid #ffffff22;border-radius:999px;padding:7px 10px;background:#ffffff08}
.nav a:hover,.nav a:focus,.nav a[aria-current="page"]{border-color:#e0b84a88;color:#fff}
.page{display:none}
.page.on{display:block}
.window{border:1px solid #d46bff;border-radius:10px;background:#05060c;box-shadow:0 0 0 1px #d46bff33,0 18px 50px #0008;overflow:hidden;margin:0 0 16px}
.window.report{border-color:#c9a227;box-shadow:0 0 0 1px #c9a22733,0 18px 50px #0008;background:#100e0c}
.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 14px;border-bottom:1px solid #ffffff14}
.window.report .bar{background:#1a1408;border-bottom-color:#c9a22744}
.who{display:flex;align-items:center;gap:8px;min-width:0;font:700 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase;color:#d7d2ea}
.window.report .who{color:var(--gold)}
.dot{width:9px;height:9px;border-radius:50%;background:var(--ok);box-shadow:0 0 10px #3dcc7a}
.when{font:700 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--gold);white-space:nowrap}
.log{margin:0;padding:8px 0;list-style:none;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace}
.log a,.log span.row{display:grid;grid-template-columns:52px 78px 1fr;gap:10px;padding:7px 14px;text-decoration:none;color:#d5d2e4}
.log a:hover,.log a:focus{background:#ffffff0a}
.log time{color:#9b97ab}
.log b{color:var(--cyan);font-weight:650}
.prompt{display:flex;align-items:center;gap:8px;padding:12px 14px;border-top:1px solid #ffffff14;font:15px/1 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eceaf4}
.prompt .cash{color:var(--gold)}
.cursor{width:8px;height:16px;background:#f0d24a;display:inline-block;animation:blink 1s steps(1) infinite}
@keyframes blink{50%{opacity:0}}
.hello{margin:0;padding:18px 16px 6px;font-size:22px;letter-spacing:-.03em}
.bullets{margin:0;padding:8px 16px 6px;list-style:none}
.bullets li{margin:0}
.bullets a,.bullets span.row{display:grid;grid-template-columns:12px 1fr;gap:10px;padding:7px 0;text-decoration:none;color:#d9d6cf}
.bullets a:hover,.bullets a:focus{color:#fff}
.mark{width:8px;height:8px;margin-top:7px;background:#8d8898}
.gate-line,.need-line{display:grid;grid-template-columns:12px 1fr;gap:10px;margin:4px 16px;padding:8px 0;text-decoration:none;font-weight:700}
.gate-line .mark,.need-line .mark{margin-top:7px}
.gate-line.ok{color:var(--ok)} .gate-line.ok .mark{background:var(--ok)}
.gate-line.warn{color:var(--warn)} .gate-line.warn .mark{background:var(--warn)}
.gate-line.bad{color:var(--bad)} .gate-line.bad .mark{background:var(--bad)}
.need-line{color:var(--warn);margin-bottom:12px} .need-line .mark{background:var(--warn)}
.need-line.quiet{color:var(--muted);font-weight:500} .need-line.quiet .mark{background:#8d8898}
.voice{margin:4px 16px 16px;padding:12px;border:1px solid #c9a22744;border-radius:10px;background:#1a1408}
.voice .label{margin:0 0 8px;color:var(--gold);font:700 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.1em;text-transform:uppercase}
.voice audio,#voice audio{display:block;width:100%;height:36px;margin-top:12px}
.voice .open{display:inline-block;margin-top:8px;color:var(--gold);font-size:13px}
.spoken{margin:12px 0 0;padding:0;list-style:none}
.spoken li{margin:0 0 8px;padding:8px 10px;border:1px solid #ffffff14;border-radius:8px;color:#e7e2d6}
.lead,h1,.eyebrow{margin:0}
.eyebrow{color:var(--gold);letter-spacing:.14em;text-transform:uppercase;font-size:11px;font-weight:700}
h1{margin-top:6px;font-size:clamp(26px,4vw,36px);letter-spacing:-.04em;line-height:1.05}
.lead{margin-top:10px;color:var(--muted);max-width:62ch}
.panel{padding:4px 2px 8px}
.panel h2,section>h2{margin:16px 0 10px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:var(--gold)}
.quiet,.note,.where{margin:4px 0 0;color:var(--muted)}
.where{color:var(--ink)}
.issue,.card,.step,.event,.notes a,.notes span.note-line,.actions a{display:block;text-decoration:none;color:inherit;border:1px solid #ffffff18;border-radius:10px;padding:10px 12px;background:#ffffff08;margin-top:8px}
.issue:hover,.card:hover,.step:hover,.event:hover,.notes a:hover,.actions a:hover,.issue:focus,.card:focus,.step:focus,.event:focus,.notes a:focus,.actions a:focus{border-color:#e0b84a88}
.kicker{margin:0;color:var(--warn);font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:700}
.rule{margin:4px 0 0;font-size:18px;letter-spacing:-.03em}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
.toolbar input{flex:1;min-width:180px;background:#05060c;border:1px solid #ffffff22;border-radius:10px;color:var(--ink);padding:8px 10px}
.filters{display:flex;gap:6px;flex-wrap:wrap}
.filters a{border:1px solid #ffffff22;border-radius:999px;padding:6px 10px;text-decoration:none;font-size:13px}
.filters a[aria-current="page"]{border-color:#e0b84a;color:var(--gold)}
.card .meta{margin:6px 0 0;color:var(--muted);font-size:13px}
.status{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase}
.status.needs_human,.status.edited_pending_gate,.status.picked{color:var(--warn)}
.status.failed,.status.started{color:var(--bad)}
.status.fixed{color:var(--ok)}
.steps{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px}
.step{margin:0}
.step b{display:block;text-transform:capitalize}
.step span{color:var(--muted);font-size:12px}
.step.done{border-color:#3dcc7a66}
ol,.notes{margin:12px 0 0;padding:0;list-style:none}
.event{display:grid;grid-template-columns:64px 1fr;gap:10px}
.event time{color:var(--muted);font-variant-numeric:tabular-nums}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:14px}
.actions a{margin:0;border-radius:999px}
.facts{margin:14px 0 0;display:grid;gap:8px}
.facts div{display:grid;grid-template-columns:140px 1fr;gap:10px}
.facts dt{color:var(--muted)}
.facts dd{margin:0}
.foot{margin-top:16px;color:#8f8aa0;font-size:12px}
.hidden{display:none}
.gate strong{display:block;font-size:28px;margin-top:8px}
@media (max-width:700px){
  .log a,.log span.row{grid-template-columns:48px 1fr;gap:4px 8px}
  .log b{grid-column:2}
  .log span.msg,.log a span.msg{grid-column:1/-1}
  .steps,.facts div{grid-template-columns:1fr}
  .hello{font-size:20px}
}
@media (prefers-reduced-motion:reduce){.cursor{animation:none}}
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
  for (const link of document.querySelectorAll(".nav a")) {
    const href = (link.getAttribute("href") || "").slice(1);
    if (href === nav) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (page === "issues") applyIssues(arg || "all");
  for (const audio of document.querySelectorAll("audio")) {
    if (!target.contains(audio)) audio.pause();
  }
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

function logTag(raw) {
  const open = raw.indexOf("[");
  const close = open === -1 ? -1 : raw.indexOf("]", open + 1);
  if (open === -1 || close === -1 || close === open + 1) return "shift";
  return raw.slice(open + 1, close);
}

function stripLogPrefix(raw) {
  const close = raw.indexOf("]");
  if (close === -1) return raw;
  let i = close + 1;
  while (raw[i] === " ") i += 1;
  return raw.slice(i);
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
    return `<section><h2>Attention</h2><p class="quiet">Nothing is recorded in the state files.</p></section>`;
  }
  const cards = items.map((row) => `<a class="issue" href="${issueHref(row.key)}"><p class="kicker">${esc(STATUS_LABEL[row.status] ?? row.status)}</p><p class="rule">${esc(row.rule)}</p><p class="where">${esc(row.where)}</p><p class="note">${esc(row.note)}</p></a>`).join("");
  const extra = model.problems.filter((problem) => !items.some((row) => problem.includes(row.key))).map((problem) => `<a class="issue" href="#notes"><p class="kicker">Also recorded</p><p class="note">${esc(problem)}</p></a>`).join("");
  return `<section><h2>Attention</h2>${cards}${extra}</section>`;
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
    return `<section class="page window report" id="step-${step}"><div class="bar"><span class="who">Pipeline</span><span class="when">${esc(step)}</span></div><div class="panel" style="padding:16px"><h1>${esc(step)}</h1><p class="lead">${esc(fact.status)}. These lines come from the saved state files.</p><ul class="notes">${fact.lines.map((line) => `<li><span class="note-line">${esc(line)}</span></li>`).join("")}</ul><div class="actions">${fact.actions.map(([href, label]) => `<a href="${esc(href)}">${esc(label)}</a>`).join("")}</div></div></section>`;
  }).join("");
  return { steps, details, status: `Shift status: ${shift.status ?? "not recorded"}. Last result: ${shift.lastStatus ?? "not recorded"}.` };
}

function reportLinks() {
  const items = [
    ["morning-comic.html", "Night recap"],
    ["morning-report.md", "Markdown report"],
    ["morning-digest.txt", "Digest"]
  ];
  if (existsSync(FILES.message)) items.push(["morning-message.txt", "Chat message"]);
  return items;
}

function readVoice() {
  let script = "";
  try {
    if (existsSync(FILES.voiceScript)) script = readFileSync(FILES.voiceScript, "utf8").trim();
  } catch {
    script = "";
  }
  return { script, audio: existsSync(FILES.voice) };
}

function voicePlayer(voice) {
  if (voice.audio) {
    return `<audio controls preload="metadata" src="morning-voice.m4a">This browser cannot play the voice note. <a href="morning-voice.m4a">Open the audio file</a>.</audio>`;
  }
  return `<p class="quiet">${voice.script ? "No audio was made for this shift. The script is below." : "No voice note is recorded for this shift."}</p>`;
}

function voiceScript(voice) {
  if (!voice.script) return "";
  return `<ol class="spoken">${voice.script.split("\n").filter(Boolean).map((line) => `<li>${esc(line)}</li>`).join("")}</ol>`;
}

function noteHref(note) {
  if (note.startsWith("Dry run:")) return "#pipeline/fix";
  if (note.startsWith("A fix is merge-ready") || note.startsWith("Nothing is auto-merged") || note.startsWith("Tirion exiting")) return "#gate";
  if (note.startsWith("Voice note")) return "#voice";
  if (note.startsWith("Comic recap")) return "morning-comic.html";
  if (note.startsWith("Chat message")) return existsSync(FILES.message) ? "morning-message.txt" : "#notes";
  if (note.startsWith("This report only states")) return "#overview";
  return "";
}

function issuePages(rows, links) {
  if (!rows.length) return `<section class="page window report" id="issue-missing"><div class="panel" style="padding:16px"><h1>Issue</h1><p class="quiet">No issues are recorded in the scan.</p><div class="actions"><a href="#issues">Back to issues</a></div></div></section>`;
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
    return `<section class="page window report" id="issue-${esc(row.key)}"><div class="bar"><span class="who">Issue</span><span class="when">${esc(label)}</span></div><div class="panel" style="padding:16px"><h1>${esc(row.rule)}</h1><p class="lead">This page shows the saved note. It does not re-scan SonarQube.</p><dl class="facts"><div><dt>Status</dt><dd>${esc(label)}</dd></div><div><dt>File</dt><dd>${esc(row.where)}</dd></div><div><dt>Severity</dt><dd>${esc(row.severity)}</dd></div><div><dt>Type</dt><dd>${esc(row.type)}</dd></div><div><dt>Rule message</dt><dd>${esc(row.message || "not recorded")}</dd></div><div><dt>Saved note</dt><dd>${esc(row.note)}</dd></div>${row.output ? `<div><dt>Recorded output</dt><dd>${esc(row.output)}</dd></div>` : ""}<div><dt>Issue key</dt><dd>${esc(row.key)}</dd></div></dl><div class="actions">${actions}</div></div></section>`;
  }).join("");
}

function logHref(tag, message) {
  if (message.includes("skip ") || message.includes("human")) return "#attention";
  if (tag === "scanner" || message.includes("issues from")) return "#issues";
  if (message.includes("dry run") || tag === "planner") return "#pipeline/fix";
  if (tag === "reporter") return "#notes";
  if (message.includes("workflow succeeded") || tag === "workflow") return "#pipeline";
  if (message.includes("starting shift") || tag === "shift") return "#timeline";
  return "#timeline";
}

function nightLog(model) {
  const file = join(DIRS.runs, `shift-${model.shift.id}.log`);
  if (!existsSync(file)) return [];
  const lines = [];
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    if (!raw.trim() || raw.includes("checkpoint saved") || raw.includes(ROOT) || raw.includes("state:")) continue;
    const tag = logTag(raw);
    let message = clean(stripLogPrefix(raw));
    if (tag === "reporter") message = "Morning report written from the saved shift.";
    if (!message) continue;
    lines.push({ time: clock(raw), tag, message, href: logHref(tag, message) });
  }
  return lines;
}

function morningBullets(model) {
  const c = model.counts;
  const bullets = [
    ["#issues", `${plural(c.found, "issue")} found. ${c.picked} picked for auto-fix.`],
    [c.needsHuman ? "#attention" : "#issues", c.needsHuman ? `${plural(c.needsHuman, "issue")} left for a person.` : "No issue was left for a person."],
    ["#pipeline/fix", model.nothingEdited ? "Dry run: nothing was edited. Tirion was not asked to change files." : `${c.fixed} fixed with the quality gate OK. ${c.failed} failed.`],
    ["#gate", c.fixed ? `${plural(c.fixed, "fix")} marked fixed after the quality gate.` : "No fix passed the quality gate."]
  ];
  for (const item of model.timeline) {
    if (item.kind === "start" || item.kind === "stop" || item.kind === "resume") bullets.push(["#timeline", `${clock(item.at)} UTC: ${item.text}`]);
  }
  if (model.source === "local") bullets.push(["#issues", "Local demo issues, not a real SonarQube scan."]);
  return bullets;
}

function gateLine(model) {
  if (model.merge.ready) return { tone: "ok", text: "SonarQube quality gate: Passed" };
  if (model.merge.gate && model.merge.gate !== "n/a") return { tone: "bad", text: `SonarQube quality gate: ${model.merge.gate}` };
  return { tone: "warn", text: `SonarQube quality gate: ${model.merge.note || "no check ran this shift"}` };
}

function needsLine(model) {
  const c = model.counts;
  const waiting = c.needsHuman + c.failed + c.pending + c.interrupted;
  if (!waiting) return { quiet: true, text: "Needs you: nothing is waiting on a person" };
  const bits = [
    c.needsHuman && `${plural(c.needsHuman, "issue")} needs a person`,
    c.failed && `${plural(c.failed, "fix")} failed`,
    c.pending && `${plural(c.pending, "issue")} waiting on the gate`,
    c.interrupted && `${c.interrupted} interrupted`
  ].filter(Boolean);
  return { quiet: false, text: `Needs you: ${bits.join(", ")}` };
}

function pageShell(id, title, body) {
  return `<section class="page window report" id="${id}"><div class="bar"><span class="who">${esc(title)}</span><span class="when">Last shift</span></div><div class="panel" style="padding:16px">${body}</div></section>`;
}

export function renderDashboard(model) {
  const rows = boardRows(model);
  const links = linksFor(model);
  const flow = pipeline(model, rows);
  const reports = reportLinks();
  const voice = readVoice();
  const log = nightLog(model);
  const gate = gateLine(model);
  const needs = needsLine(model);
  const shift = readJson(FILES.shift, {});
  const prompt = `${model.nothingEdited ? "dry run" : "live shift"} · ${shift.status ?? "status not recorded"} · ${duration(model.shift.startedAt, model.shift.endedAt)}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift dashboard ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body><div class="app">
<nav class="nav" aria-label="Dashboard">
<a href="#overview">Overview</a>
<a href="#attention">Attention</a>
<a href="#issues">Issues</a>
<a href="#gate">Quality gate</a>
<a href="#pipeline">Pipeline</a>
<a href="#timeline">Timeline</a>
<a href="#notes">Notes</a>
<a href="#voice">Voice note</a>
${reports.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}
</nav>
<section class="page on" id="overview">
<article class="window">
<div class="bar"><span class="who"><i class="dot" aria-hidden="true"></i> runs/night-shift.log</span><span class="when">${esc(clock(model.shift.startedAt))} UTC</span></div>
${log.length ? `<ol class="log">${log.map((line) => `<li><a href="${esc(line.href)}"><time>${esc(line.time)}</time><b>${esc(line.tag)}</b><span class="msg">${esc(line.message)}</span></a></li>`).join("")}</ol>` : `<p class="quiet" style="padding:16px">No shift log is recorded for this run.</p>`}
<div class="prompt"><span class="cash">$</span><span>${esc(prompt)}</span><i class="cursor" aria-hidden="true"></i></div>
</article>
<article class="window report">
<div class="bar"><span class="who">☀ Morning report</span><span class="when">${esc(clock(model.shift.endedAt) || clock(model.shift.startedAt))} UTC</span></div>
<p class="hello">Good morning. Here is what the last shift recorded.</p>
<ul class="bullets">${morningBullets(model).map(([href, text]) => `<li><a href="${href}"><i class="mark" aria-hidden="true"></i><span>${esc(text)}</span></a></li>`).join("")}</ul>
<a class="gate-line ${gate.tone}" href="#gate"><i class="mark" aria-hidden="true"></i><span>${esc(gate.text)}</span></a>
<a class="need-line${needs.quiet ? " quiet" : ""}" href="${needs.quiet ? "#notes" : "#attention"}"><i class="mark" aria-hidden="true"></i><span>${esc(needs.text)}</span></a>
<div class="voice">
<p class="label">Voice note</p>
${voicePlayer(voice)}
<a class="open" href="#voice">Open the spoken script</a>
</div>
</article>
<p class="lead">This page is a snapshot of the last shift. It does not re-scan SonarQube. ${model.nothingEdited ? "Dry run: nothing in this repository was edited. " : ""}${model.source === "local" ? "Local demo issues, not a real SonarQube scan. " : ""}Nothing is auto-merged.</p>
</section>
${pageShell("attention", "Attention", `<h1>What needs a decision</h1>${attention(model, rows)}`)}
${pageShell("issues", "Issues", `<h1>Saved scan</h1>${rows.length ? `<div class="toolbar"><input id="issue-search" type="search" placeholder="Search rule, file, or note" aria-label="Search issues"><div class="filters">${filters()}</div></div><div class="cards">${rows.map(issueCard).join("")}</div><p class="quiet hidden" id="issue-empty">No issues match this filter.</p>` : `<p class="quiet">No issues are recorded in the scan.</p>`}`)}
${issuePages(rows, links)}
${pageShell("gate", "Quality gate", `<h1>${model.merge.ready ? "Merge-ready" : "Not merge-ready"}</h1><p class="quiet">${esc(model.merge.gate ?? "n/a")}</p><strong>${model.merge.ready ? "Ready" : "Not ready"}</strong><p class="note">${esc(model.merge.note)}</p><p class="lead">A fix is merge-ready only when Tirion edited the file, the SonarQube quality gate is OK, and the issue is no longer open. This page does not re-scan SonarQube. Nothing is auto-merged.</p><div class="actions">${links.project ? `<a href="${esc(links.project)}">Open the project on SonarQube</a>` : ""}<a href="#notes">Open the notes</a><a href="#overview">Back to overview</a></div>`)}
${pageShell("pipeline", "Pipeline", `<h1>Workflow steps</h1>${flow.steps}<p class="quiet">${esc(flow.status)}</p>`)}
${flow.details}
${pageShell("timeline", "Timeline", `<h1>Stops and resumes</h1>${model.timeline.length ? `<ol>${model.timeline.map((item, index) => `<li><a class="event" href="#timeline/${index}"><time>${esc(clock(item.at))}</time><span>${esc(item.text)}</span></a></li>`).join("")}</ol>` : `<p class="quiet">None recorded.</p>`}`)}
${model.timeline.map((item, index) => pageShell(`moment-${index}`, "Timeline", `<h1>${esc(clock(item.at))}</h1><p class="lead">${esc(item.text)}</p><p class="quiet">${esc(item.at)}</p><div class="actions"><a href="#timeline">Back to timeline</a></div>`)).join("")}
${pageShell("notes", "Notes", `<h1>How to read this</h1><ul class="notes">${model.notes.map((note) => {
    const href = noteHref(note);
    return `<li>${href ? `<a href="${esc(href)}">${esc(note)}</a>` : `<span class="note-line">${esc(note)}</span>`}</li>`;
  }).join("")}</ul><div class="actions"><a href="#voice">Voice note</a>${reports.map(([href, label]) => `<a href="${href}">${label}</a>`).join("")}</div>`)}
${pageShell("voice", "Voice note", `<h1>Read by the agents</h1><p class="lead">Scanner, Fixer, and Reporter each read one line from this saved shift. Press play. Nothing is sent, and this page does not re-scan SonarQube.</p>${voicePlayer(voice)}${voiceScript(voice)}<div class="actions">${voice.audio ? `<a href="morning-voice.m4a">Open the audio file</a>` : ""}${voice.script ? `<a href="morning-voice.txt">Open the script</a>` : ""}<a href="#overview">Back to overview</a></div>`)}
${pageShell("missing", "Missing", `<h1>Page not recorded</h1><p class="quiet">That dashboard page is not in this snapshot.</p><div class="actions"><a href="#overview">Back to overview</a></div>`)}
<p class="foot">Built from the last shift state files only. ${esc(model.delivery ?? "")}</p>
</div>
<script>${SCRIPT}</script>
</body></html>
`;
}
