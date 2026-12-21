// Night Shift recap: a hackathon morning story. One static HTML file, no network.
// Counts come from the report model. Earlier nights come only from runs/shift-*.log.
// Failures stay failures. Issue notes appear after a tap. No tokens, prompts, or home paths.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DIRS, FILES } from "./config.mjs";
import { esc } from "./dashboard.mjs";
import { STATUS_LABEL, clean } from "./report-data.mjs";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const troubleOf = (c) => c.failed + c.interrupted + c.pending + c.needsHuman;

/** The night's title, chosen only from the counts. */
export function nightTitle(model) {
  const c = model.counts;
  if (troubleOf(c)) return "The Stubborn Night";
  if (c.fixed) return "The Clean Sweep";
  return model.nothingEdited ? "The Rehearsal Night" : "The Quiet Night";
}

const count = (model, kind) => model.timeline.filter((t) => t.kind === kind).length;

function clock(iso) {
  const stamp = String(iso ?? "");
  return stamp.length >= 16 ? stamp.slice(11, 16) : stamp;
}

function durationLabel(start, end) {
  const ms = Date.parse(end) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return "under a second";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

/** Facts pulled from one shift log. Prompts, paths, and tokens stay out. */
export function parseShiftLog(text, file = "") {
  const lines = String(text ?? "").split("\n").filter(Boolean);
  if (!lines.length) return null;
  const start = lines.find((line) => line.includes("starting shift"));
  const id = start?.match(/starting shift (\S+)/)?.[1] ?? file.replace(/^shift-/, "").replace(/\.log$/, "");
  const mode = start?.match(/\((dry run|live)\)/)?.[1] ?? "unknown";
  const scan = lines.find((line) => line.includes("[scanner]") && /issues from/.test(line));
  const plan = lines.find((line) => line.includes("picked ") && line.includes(" of "));
  const found = Number(scan?.match(/\[scanner\] (\d+) issues/)?.[1]);
  const picked = Number(plan?.match(/picked (\d+) of/)?.[1]);
  const skipped = Number(plan?.match(/skipped (\d+)/)?.[1]);
  const source = scan?.includes("sonarqube:") ? "SonarQube scan" : scan?.includes("local") ? "local demo list" : "source not recorded";
  const failed = lines.filter((line) => /: failed \(/.test(line)).length;
  const stopped = lines.some((line) => /SIGTERM|SIGINT|received during/.test(line));
  const resumed = lines.some((line) => line.includes("RESUMING shift"));
  const succeeded = lines.some((line) => line.includes("workflow succeeded"));
  const notes = [];
  for (const line of lines) {
    const skip = line.match(/skip \S+ \(([^)]+)\): (.+)$/);
    if (skip) notes.push(`${skip[1]} skipped: ${clean(skip[2])}`);
    const fail = line.match(/ (\S+): failed \((.+)\)$/);
    if (fail) notes.push(`Failed: ${clean(fail[2])}`);
    if (line.includes("SIGTERM")) notes.push("SIGTERM stopped the shift. Progress was saved.");
    if (line.includes("RESUMING shift")) notes.push("The next start resumed from the checkpoint.");
    if (line.includes("dry run, would run") && !notes.some((n) => n.startsWith("Dry run"))) notes.push("Dry run: Tirion was not asked to edit.");
  }
  const first = lines[0].slice(0, 24);
  const last = lines.at(-1).slice(0, 24);
  return {
    id,
    mode,
    found: Number.isFinite(found) ? found : null,
    picked: Number.isFinite(picked) ? picked : null,
    skipped: Number.isFinite(skipped) ? skipped : null,
    failed,
    stopped,
    resumed,
    succeeded,
    source,
    duration: durationLabel(first, last),
    notes: [...new Set(notes)].slice(0, 6)
  };
}

export function readNightArchive() {
  if (!existsSync(DIRS.runs)) return [];
  return readdirSync(DIRS.runs)
    .filter((file) => /^shift-.+\.log$/.test(file))
    .sort()
    .reverse()
    .map((file) => parseShiftLog(readFileSync(join(DIRS.runs, file), "utf8"), file))
    .filter(Boolean);
}

function currentLogEvents(model) {
  const file = join(DIRS.runs, `shift-${model.shift.id}.log`);
  const events = model.timeline.map((t) => ({ at: clock(t.at), label: t.kind, more: clean(t.text) }));
  if (!existsSync(file)) return events;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const at = clock(line.slice(0, 24));
    if (line.includes("[scanner]") && /issues from/.test(line)) {
      const n = line.match(/\[scanner\] (\d+) issues/)?.[1] ?? "?";
      events.push({ at, label: "scan", more: `Scanner recorded ${n} issue${n === "1" ? "" : "s"}.` });
    } else if (line.includes("picked ") && line.includes("skipped ")) {
      events.push({ at, label: "plan", more: clean(line.replace(/^\S+ \[planner\] /, "")) });
    } else if (/: failed \(/.test(line)) {
      events.push({ at, label: "failed", more: clean(line.replace(/^\S+ \[planner\] /, "").replace(/^\S+: /, "")) });
    } else if (line.includes("workflow succeeded")) {
      events.push({ at, label: "done", more: "The workflow finished." });
    }
  }
  return events;
}

/** Badges are plain facts about the night, never praise for a failure. */
export function badges(model) {
  const c = model.counts;
  const out = [];
  if (count(model, "stop") && count(model, "resume")) out.push("Survived a kill: stopped, then picked up from disk");
  if (model.nothingEdited) out.push("Dry-run discipline: nothing was edited");
  if (c.fixed) out.push(`Gate keeper: ${plural(c.fixed, "fix")} passed the quality gate`);
  if (troubleOf(c)) out.push(`Honest report: ${plural(troubleOf(c), "problem")} listed first`);
  if (model.source === "local") out.push("Labelled demo: local issues, not a real scan");
  return out;
}

export function buildSummary(model) {
  const c = model.counts;
  return [
    `Night Shift ${model.shift.id} (${model.mode.label}): ${nightTitle(model)}`,
    `Found ${c.found}, picked ${c.picked}, fixed (gate OK) ${c.fixed}, failed ${c.failed}, needs a human ${c.needsHuman}.`,
    `Stops ${count(model, "stop")}, resumes ${count(model, "resume")}. Merge-ready: ${model.merge.ready ? "yes" : "no"}. Nothing is auto-merged.`
  ].join("\n");
}

function problemItems(model) {
  const seen = new Set();
  const items = [];
  for (const a of model.attempts.filter((x) => x.status !== "fixed")) {
    seen.add(a.key);
    items.push({ label: `${a.rule} · ${a.where} · ${STATUS_LABEL[a.status]}`, more: a.note });
  }
  for (const h of model.needsHuman) {
    if (seen.has(h.key)) continue;
    items.push({ label: `${h.rule} · ${h.where} · needs a human`, more: h.reason });
  }
  return items.slice(0, 6);
}

function sourceLabel(model) {
  return model.source === "local" ? "local demo list" : "SonarQube scan";
}

function fixerCard(model) {
  const c = model.counts;
  if (!c.picked) {
    return {
      id: "fixer",
      tone: c.needsHuman ? "warn" : "ok",
      kicker: "The Fixer",
      big: "0",
      unit: "issues picked",
      line: c.needsHuman ? "Nothing was safe to auto-fix. A human still has to decide." : "Nothing was waiting on the Fixer."
    };
  }
  const bad = c.failed + c.interrupted + c.pending;
  return {
    id: "fixer",
    tone: bad ? "bad" : c.fixed ? "ok" : "warn",
    kicker: "The Fixer",
    big: String(c.fixed),
    unit: "fixed with the gate OK",
    line: model.nothingEdited
      ? `Picked ${c.picked}. Failed: ${c.failed}. Dry run: nothing was edited.`
      : `Picked ${c.picked}. Failed: ${c.failed}. Check git diff before merging.`
  };
}

function troubleCard(model) {
  const c = model.counts;
  const trouble = troubleOf(c);
  if (!trouble) {
    return { id: "trouble", tone: "ok", kicker: "Needs you", big: "0", unit: "open items", line: "No failures or open items are recorded in the state files." };
  }
  const bits = [
    c.failed && plural(c.failed, "failure"),
    c.interrupted && `${c.interrupted} interrupted`,
    c.pending && `${c.pending} waiting on the gate`,
    c.needsHuman && `${c.needsHuman} ${c.needsHuman === 1 ? "needs" : "need"} a human`
  ].filter(Boolean);
  return {
    id: "trouble",
    tone: "bad",
    kicker: "Needs you",
    big: String(trouble),
    unit: trouble === 1 ? "item needs a look" : "items need a look",
    line: bits.join(" · ")
  };
}

function nightCard(model) {
  const stops = count(model, "stop");
  const resumes = count(model, "resume");
  if (!stops && !resumes) {
    return { id: "night", tone: "ok", kicker: "The night", big: "1", unit: "straight run", line: "No stop was recorded. The shift ran straight through." };
  }
  return {
    id: "night",
    tone: "warn",
    kicker: "Plot twist",
    big: String(stops),
    unit: stops === 1 ? "stop" : "stops",
    line: `${plural(stops, "stop")}, ${plural(resumes, "resume")}. Progress was on disk, so the crew carried on.`
  };
}

export function buildCards(model, archive = readNightArchive()) {
  const c = model.counts;
  const local = model.source === "local" ? " These are local demo issues, not a real SonarQube scan." : "";
  const items = problemItems(model);
  const earned = badges(model);
  const earlier = archive.filter((night) => night.id !== model.shift.id);
  const events = currentLogEvents(model);
  const span = durationLabel(model.shift.startedAt, model.shift.endedAt);
  const cards = [
    {
      id: "cover",
      tone: "intro",
      kicker: "Night Shift Recap",
      big: nightTitle(model),
      unit: span ? `${model.mode.label} · ${span}` : model.mode.label,
      line: `Source: ${sourceLabel(model)}.${local} Tap through the night.`
    },
    troubleCard(model),
    {
      id: "scanner",
      tone: "scan",
      kicker: "The Scanner",
      big: String(c.found),
      unit: c.found === 1 ? "issue found" : "issues found",
      line: `The Scanner found ${plural(c.found, "issue")}.${local}`
    },
    fixerCard(model)
  ];
  if (items.length) {
    cards.push({
      id: "notes",
      tone: "bad",
      kicker: "Open the note",
      big: String(items.length),
      unit: items.length === 1 ? "issue to look at" : "issues to look at",
      line: "Tap a problem to read the saved note.",
      items
    });
  }
  if (events.length) {
    cards.push({
      id: "timeline",
      tone: "scan",
      kicker: "The timeline",
      big: String(events.length),
      unit: events.length === 1 ? "recorded moment" : "recorded moments",
      line: "Tap a moment. These lines come from this shift's log and state.",
      events
    });
  }
  cards.push(nightCard(model));
  if (earlier.length) {
    cards.push({
      id: "archive",
      tone: "intro",
      kicker: "Earlier nights",
      big: String(earlier.length),
      unit: earlier.length === 1 ? "shift log on disk" : "shift logs on disk",
      line: "Tap a night. Each line is taken from that shift's log, not from memory.",
      nights: earlier
    });
  }
  if (earned.length) {
    cards.push({
      id: "badges",
      tone: "intro",
      kicker: "From the files",
      big: String(earned.length),
      unit: earned.length === 1 ? "badge" : "badges",
      line: "Each one is true of tonight's state files.",
      badges: earned
    });
  }
  cards.push({
    id: "merge",
    tone: model.merge.ready ? "ok" : "bad",
    kicker: "Merge desk",
    big: model.merge.ready ? "Yes" : "No",
    unit: "merge-ready",
    line: model.merge.ready
      ? "The quality gate is OK and the fixed issues are closed. Nothing is auto-merged."
      : `${model.merge.note}. Nothing is auto-merged.`
  });
  cards.push({
    id: "poster",
    tone: "poster",
    kicker: "That's the night",
    big: nightTitle(model),
    unit: model.nothingEdited ? "Dry run · honest recap" : `${model.mode.label} · honest recap`,
    line: "Same numbers as the dashboard. Tap a count to jump.",
    stats: [
      { n: String(c.found), label: "found", jump: "scanner" },
      { n: String(c.picked), label: "picked", jump: "fixer" },
      { n: String(c.fixed), label: "fixed", jump: "fixer" },
      { n: String(c.failed), label: "failed", jump: "trouble" },
      { n: String(c.needsHuman), label: "human", jump: items.length ? "notes" : "trouble" },
      { n: model.merge.ready ? "Yes" : "No", label: "merge", jump: "merge" }
    ],
    summary: buildSummary(model)
  });
  return cards;
}

const CSS = `
:root{--ink:#f7f4ee;--muted:#c8c2b6;--line:#ffffff2e}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#050507;color:var(--ink);font:16px/1.4 "Avenir Next","Segoe UI",ui-sans-serif,system-ui,sans-serif}
body{display:flex;align-items:center;justify-content:center}
.stage{position:relative;width:min(430px,100vw);height:min(860px,100dvh);overflow:hidden;background:#09090d;container-type:size;isolation:isolate}
.slide{position:absolute;inset:0;padding:clamp(58px,10cqh,78px) 22px 88px;display:flex;flex-direction:column;opacity:0;visibility:hidden;transform:translateY(16px) scale(.985);transition:opacity .45s ease,transform .45s ease,visibility .45s;overflow:hidden}
.slide.show{opacity:1;visibility:visible;transform:none;z-index:4;pointer-events:none}
.slide::before,.slide::after{content:"";position:absolute;border-radius:50%;filter:blur(40px);pointer-events:none;z-index:0}
.slide>*{position:relative;z-index:1}
.intro{background:radial-gradient(120% 80% at 10% 0%,#3a2a86 0%,#120c28 46%,#07070c 100%)}
.intro::before{width:220px;height:220px;left:-40px;top:80px;background:#7b5cff88}
.intro::after{width:180px;height:180px;right:-30px;bottom:120px;background:#ff4d8d55}
.scan{background:radial-gradient(120% 80% at 90% 0%,#0e6f78 0%,#08262c 50%,#061014 100%)}
.scan::before{width:240px;height:240px;right:-50px;top:40px;background:#2ee0c688}
.ok{background:radial-gradient(120% 80% at 0% 100%,#0d6b45 0%,#082016 52%,#050806 100%)}
.ok::before{width:220px;height:220px;left:-40px;bottom:40px;background:#3dffa855}
.warn{background:radial-gradient(120% 80% at 100% 0%,#8a5a08 0%,#2a1c08 50%,#100c06 100%)}
.warn::before{width:220px;height:220px;right:-40px;top:70px;background:#ffc85766}
.bad{background:radial-gradient(120% 80% at 0% 0%,#8d2233 0%,#2a0c12 50%,#0c0608 100%)}
.bad::before{width:240px;height:240px;left:-50px;top:60px;background:#ff5a6a66}
.poster{background:radial-gradient(90% 70% at 50% 0%,#2a2458 0%,#0c0b14 48%,#050507 100%)}
.poster::after{width:260px;height:260px;left:20%;bottom:-40px;background:#6d5cff44}
.bars{position:absolute;top:12px;left:14px;right:14px;display:flex;gap:4px;z-index:6}
.bars i{flex:1;height:3px;border-radius:99px;background:linear-gradient(90deg,#fff var(--p,0%),#ffffff3d var(--p,0%));cursor:pointer}
.top{position:absolute;top:24px;left:16px;right:16px;z-index:6;display:flex;align-items:center;justify-content:space-between;gap:8px}
.brand{margin:0;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#ffffffc7}
.tools{display:flex;gap:6px}
.play,.chapters{border:1px solid #ffffff40;border-radius:999px;background:#ffffff14;color:#fff;font-family:inherit;font-size:11px;font-weight:650;line-height:1;letter-spacing:.08em;text-transform:uppercase;padding:7px 10px;cursor:pointer}
.kicker{margin:8px 0 0;letter-spacing:.18em;text-transform:uppercase;font-size:12px;font-weight:700;color:var(--muted)}
.hero{margin-top:auto;padding-bottom:4px}
.slide.dense .hero{margin-top:clamp(14px,4cqh,36px)}
.slide.dense .big{font-size:clamp(44px,11cqh,76px)}
.slide.dense .big.long{font-size:clamp(28px,6cqh,42px)}
.big{margin:0;font-size:clamp(64px,18cqh,112px);line-height:.86;font-weight:760;letter-spacing:-.06em;font-variant-numeric:tabular-nums}
.big.long{font-size:clamp(34px,7.2cqh,52px);line-height:.98;letter-spacing:-.045em}
.unit{margin-top:10px;font-size:clamp(18px,3cqh,24px);font-weight:650;letter-spacing:-.02em}
.line{margin:12px 0 0;max-width:32ch;color:var(--muted);font-size:clamp(14px,2.3cqh,16px)}
.poster .hero{margin-top:12px}
.poster .big{font-size:clamp(28px,6cqh,44px)}
.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}
.stat{pointer-events:auto;background:#ffffff10;border:1px solid var(--line);border-radius:16px;padding:8px;text-align:left;color:inherit;font-family:inherit;font-size:inherit;font-weight:inherit;font-style:inherit;line-height:inherit;cursor:pointer}
.stat b{display:block;font-size:clamp(22px,4.2cqh,30px);letter-spacing:-.04em;font-weight:740}
.stat span{display:block;margin-top:2px;color:var(--muted);font-size:11px;letter-spacing:.12em;text-transform:uppercase}
.nav{position:absolute;inset:0;display:flex;z-index:3}
.nav button{border:0;background:transparent;cursor:pointer}
.nav .prev{flex:0 0 32%}.nav .next{flex:1}
.hint{position:absolute;left:0;right:0;bottom:16px;text-align:center;font-size:11px;letter-spacing:.08em;text-transform:uppercase;z-index:6;color:#ffffffb0;pointer-events:none}
html:not(.story) .stage{height:auto;overflow:visible}
html:not(.story) .slide{position:relative;min-height:100dvh;opacity:1;visibility:visible;transform:none;padding-bottom:28px;pointer-events:auto}
html:not(.story) .nav,html:not(.story) .bars,html:not(.story) .hint,html:not(.story) .play,html:not(.story) .top,html:not(.story) .sheet{display:none}
.list{list-style:none;margin:12px 0 0;padding:0;max-height:28cqh;overflow:auto}
.slide[data-card="archive"] .list,.slide[data-card="timeline"] .list{max-height:42cqh}
.list li{margin:8px 0}
.list,.item,.copy,.replay,.more,.chapters,.sheet,.night,.event{pointer-events:auto}
.item,.copy,.replay,.night,.event{position:relative;z-index:7;font-family:inherit;font-size:13px;font-weight:650;line-height:1.3}
.item,.night,.event{width:100%;text-align:left;background:#ffffff12;color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:10px 12px;cursor:pointer}
.event{display:flex;gap:10px;align-items:baseline}
.event b{min-width:42px;color:#fff}
.more{position:relative;z-index:7;margin-top:6px;background:#00000066;border-radius:12px;padding:10px 12px;color:#f3efe6;font-size:13px}
.badges{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.badge{background:#ffffff12;border:1px solid var(--line);border-radius:14px;padding:10px 12px;font-size:13px}
.actions{display:flex;gap:8px;margin-top:12px}
.copy,.replay{border:0;border-radius:999px;padding:11px 16px;cursor:pointer}
.copy{background:#fff;color:#111}
.replay{background:#ffffff16;color:#fff;border:1px solid var(--line)}
.copied{position:relative;z-index:7;min-height:1.3em;margin-top:8px;color:var(--muted);font-size:12px}
.sheet{position:absolute;inset:auto 12px 48px;z-index:8;max-height:58%;overflow:auto;background:#0c0c12f2;border:1px solid var(--line);border-radius:18px;padding:12px}
.sheet[hidden]{display:none}
.sheet button{display:block;width:100%;margin:4px 0;text-align:left;background:transparent;color:var(--ink);border:0;border-radius:10px;padding:8px 10px;font-family:inherit;font-size:13px;font-weight:650;cursor:pointer}
.sheet button[aria-current="true"]{background:#ffffff18}
.slide.show .kicker{animation:rise .55s ease both}
.slide.show .hero{animation:rise .6s .08s ease both}
.slide.show .list,.slide.show .badges,.slide.show .stats{animation:rise .6s .16s ease both}
@keyframes rise{from{transform:translateY(18px);opacity:0}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){
  .slide,.slide.show .kicker,.slide.show .hero,.slide.show .list,.slide.show .badges,.slide.show .stats{animation:none;transition:none}
}
@media (max-height:700px){
  .slide{padding-bottom:78px}
  .big{font-size:clamp(52px,16cqh,84px)}
  .slide.dense .big{font-size:clamp(36px,9cqh,58px)}
  .line{margin-top:8px}
  .list{max-height:24cqh}
}
`;

const SCRIPT = `
document.documentElement.classList.add("story");
const slides=[...document.querySelectorAll(".slide")];
const bars=[...document.querySelectorAll(".bars i")];
const hint=document.querySelector(".hint");
const playBtn=document.querySelector(".play");
const sheet=document.querySelector(".sheet");
const DURATION=6500,TICK=80;
let i=0,elapsed=0,heldAt=0,wasPaused=false,frame=0;
let paused=matchMedia("(prefers-reduced-motion: reduce)").matches;
const label=()=>{playBtn.textContent=paused?"Play":"Pause";playBtn.setAttribute("aria-pressed",String(!paused))};
function countUp(slide){
  cancelAnimationFrame(frame);
  const nodes=[...slide.querySelectorAll("[data-n]")];
  if(!nodes.length||matchMedia("(prefers-reduced-motion: reduce)").matches){
    nodes.forEach((el)=>{el.textContent=el.dataset.n});
    return;
  }
  const t0=performance.now();
  const tick=(now)=>{
    const t=Math.min(1,(now-t0)/780);
    const eased=1-Math.pow(1-t,3);
    nodes.forEach((el)=>{el.textContent=String(Math.round(Number(el.dataset.n)*eased))});
    if(t<1) frame=requestAnimationFrame(tick);
  };
  nodes.forEach((el)=>{el.textContent="0"});
  frame=requestAnimationFrame(tick);
}
function markSheet(){
  [...sheet.querySelectorAll("button")].forEach((btn,idx)=>btn.setAttribute("aria-current",String(idx===i)));
}
function show(n){
  i=Math.max(0,Math.min(slides.length-1,n));
  elapsed=0;
  slides.forEach((s,idx)=>s.classList.toggle("show",idx===i));
  bars.forEach((b,idx)=>b.style.setProperty("--p",idx<i?"100%":"0%"));
  hint.textContent=i===slides.length-1?"End of the recap. Replay, or tap left.":"Hold to pause. Tap to continue.";
  markSheet();
  countUp(slides[i]);
}
function jump(id){
  const idx=slides.findIndex((s)=>s.dataset.card===id);
  if(idx>=0) show(idx);
}
function step(){
  if(paused||document.hidden||!sheet.hidden) return;
  elapsed+=TICK;
  bars[i].style.setProperty("--p",Math.min(100,elapsed*100/DURATION)+"%");
  if(elapsed>=DURATION&&i<slides.length-1) show(i+1);
}
function interactive(target){return target.closest(".item,.copy,.replay,.play,.bars,.more,.chapters,.sheet,.night,.event,.stat")}
function press(e){
  if(interactive(e.target)) return;
  heldAt=Date.now();
  wasPaused=paused;
  paused=true;
  label();
}
function release(delta,cancelled){
  if(!heldAt) return;
  const quick=Date.now()-heldAt<220;
  heldAt=0;
  paused=wasPaused;
  label();
  if(quick&&!cancelled) show(i+delta);
}
for(const [sel,delta] of [[".prev",-1],[".next",1]]){
  const btn=document.querySelector(sel);
  btn.addEventListener("pointerdown",press);
  btn.addEventListener("pointerup",()=>release(delta,false));
  btn.addEventListener("pointerleave",()=>{if(heldAt) release(delta,true)});
  btn.addEventListener("click",(e)=>{if(e.detail===0) show(i+delta)});
}
bars.forEach((b,idx)=>b.addEventListener("click",()=>show(idx)));
playBtn.addEventListener("click",()=>{paused=!paused;label()});
document.querySelector(".chapters").addEventListener("click",()=>{
  sheet.hidden=!sheet.hidden;
  paused=true;label();
});
function copySummary(btn){
  const out=btn.closest(".slide").querySelector(".copied");
  const failed="Could not copy here. Use the dashboard text instead.";
  const done=()=>{out.textContent="Copied. Nothing was sent."};
  const fallback=()=>{
    const area=document.createElement("textarea");
    area.value=btn.dataset.summary;
    area.setAttribute("readonly","");
    area.style.position="fixed";
    area.style.left="-9999px";
    document.body.appendChild(area);
    area.select();
    const ok=document.execCommand("copy");
    area.remove();
    out.textContent=ok?"Copied. Nothing was sent.":failed;
  };
  if(!navigator.clipboard){fallback();return}
  navigator.clipboard.writeText(btn.dataset.summary).then(done,fallback);
}
function toggle(btn){
  const more=btn.nextElementSibling;
  more.hidden=!more.hidden;
  btn.setAttribute("aria-expanded",String(!more.hidden));
  paused=true;label();
}
document.querySelector(".stage").addEventListener("click",(e)=>{
  const item=e.target.closest(".item,.night,.event");
  if(item){toggle(item);return}
  const go=e.target.closest("[data-go]");
  if(go){sheet.hidden=true;show(Number(go.dataset.go));return}
  const jumpBtn=e.target.closest("[data-jump]");
  if(jumpBtn){jump(jumpBtn.dataset.jump);return}
  if(e.target.closest(".copy")) copySummary(e.target.closest(".copy"));
  else if(e.target.closest(".replay")){paused=false;label();show(0)}
});
document.addEventListener("keydown",(e)=>{
  if(e.key==="ArrowRight"||e.key===" "){e.preventDefault();show(i+1)}
  if(e.key==="ArrowLeft") show(i-1);
  if(e.key==="Home") show(0);
  if(e.key==="End") show(slides.length-1);
  if(e.key==="c"||e.key==="C"){sheet.hidden=!sheet.hidden;paused=true;label()}
  if(e.key==="Escape") sheet.hidden=true;
  if(e.key==="p"||e.key==="P"){paused=!paused;label()}
});
let x0=null;
document.addEventListener("touchstart",(e)=>{x0=e.changedTouches[0].clientX},{passive:true});
document.addEventListener("touchend",(e)=>{
  if(x0==null) return;
  const dx=e.changedTouches[0].clientX-x0;
  if(dx<-40) show(i+1);
  if(dx>40) show(i-1);
  x0=null;
},{passive:true});
document.addEventListener("visibilitychange",()=>{if(document.hidden){paused=true;label()}});
label();
show(0);
setInterval(step,TICK);
`;

function nightLabel(night) {
  const found = night.found == null ? "found ?" : `${night.found} found`;
  const picked = night.picked == null ? "picked ?" : `${night.picked} picked`;
  const twist = night.stopped || night.resumed ? " · stopped and resumed" : "";
  return `${night.id} · ${night.mode} · ${found} · ${picked}${night.failed ? ` · ${night.failed} failed` : ""}${twist}`;
}

function extras(k) {
  if (k.items) {
    return `<ul class="list">${k.items.map((i) => `<li><button class="item" type="button" aria-expanded="false">${esc(i.label)}</button><div class="more" hidden>${esc(i.more)}</div></li>`).join("")}</ul>`;
  }
  if (k.events) {
    return `<ul class="list">${k.events.map((e) => `<li><button class="event" type="button" aria-expanded="false"><b>${esc(e.at)}</b><span>${esc(e.label)}</span></button><div class="more" hidden>${esc(e.more)}</div></li>`).join("")}</ul>`;
  }
  if (k.nights) {
    return `<ul class="list">${k.nights.map((n) => `<li><button class="night" type="button" aria-expanded="false">${esc(nightLabel(n))}</button><div class="more" hidden>${esc([n.source, n.duration, n.succeeded ? "workflow succeeded" : "workflow success not recorded", ...n.notes].filter(Boolean).join(" · "))}</div></li>`).join("")}</ul>`;
  }
  if (k.badges) return `<div class="badges">${k.badges.map((b) => `<div class="badge">${esc(b)}</div>`).join("")}</div>`;
  if (k.stats) {
    const tiles = k.stats.map((s) => `<button class="stat" type="button" data-jump="${esc(s.jump)}"><b${/^\d+$/.test(s.n) ? ` data-n="${esc(s.n)}"` : ""}>${esc(s.n)}</b><span>${esc(s.label)}</span></button>`).join("");
    return `<div class="stats">${tiles}</div><div class="actions"><button class="copy" type="button" data-summary="${esc(k.summary)}">Copy summary</button><button class="replay" type="button">Replay</button></div><div class="copied" role="status"></div>`;
  }
  return "";
}

function slide(k) {
  const long = String(k.big).length > 4 ? " long" : "";
  const numeric = /^\d+$/.test(k.big) ? ` data-n="${k.big}"` : "";
  const dense = k.items || k.badges || k.stats || k.events || k.nights ? " dense" : "";
  return `<section class="slide ${esc(k.tone)}${dense}" data-card="${esc(k.id)}">
<p class="kicker">${esc(k.kicker)}</p>
<div class="hero"><div class="big${long}"${numeric}>${esc(k.big)}</div><div class="unit">${esc(k.unit)}</div><p class="line">${esc(k.line)}</p>${extras(k)}</div>
</section>`;
}

export function renderComic(model) {
  const cards = buildCards(model);
  const bars = cards.map(() => "<i></i>").join("");
  const chapters = cards.map((k, idx) => `<button type="button" data-go="${idx}">${esc(k.kicker)}</button>`).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift Recap ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body>
<main class="stage">
<div class="bars">${bars}</div>
<div class="top"><p class="brand">Night Shift · ${esc(model.mode.label)}</p><div class="tools"><button class="chapters" type="button">Chapters</button><button class="play" type="button" aria-pressed="true">Pause</button></div></div>
${cards.map(slide).join("")}
<div class="sheet" hidden>${chapters}</div>
<div class="nav"><button class="prev" type="button" aria-label="Previous panel"></button><button class="next" type="button" aria-label="Next panel"></button></div>
<div class="hint">Hold to pause. Tap to continue.</div>
</main>
<script>${SCRIPT}</script>
</body></html>
`;
}

/** Writes the recap to disk. Returns { file, line }; line is the honest note for the reports. */
export function writeComic(model) {
  mkdirSync(dirname(FILES.comic), { recursive: true });
  writeFileSync(FILES.comic, renderComic(model));
  return { file: FILES.comic, line: "Comic recap was written to disk; it was not sent anywhere." };
}

// Older name used while the recap was a four-panel strip.
export function buildPanels(model) {
  return buildCards(model).slice(1, 5).map((k) => ({ who: k.kicker, mood: k.tone === "ok" || k.tone === "scan" ? "ok" : "sad", text: k.line }));
}
