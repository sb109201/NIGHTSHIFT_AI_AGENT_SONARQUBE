// Night Shift recap: a comic-strip story of the night, in the tap-through style of Spotify Wrapped, YouTube Recap
// and Rapido's year wrap. One static HTML file (inline CSS and a tiny story player, no network). Every line is a
// fixed sentence filled with counts from the report model. Failures are never dressed up as a win. The only issue text
// is the saved note of an unfixed issue, shown when tapped; no URLs or tokens. The script touches only the page.
// It autoplays (not with reduced motion), pauses while a card is held, and copies the summary only when asked.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FILES } from "./config.mjs";
import { esc } from "./dashboard.mjs";
import { STATUS_LABEL } from "./report-data.mjs";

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

function itemsCard(model) {
  const items = model.attempts
    .filter((a) => a.status !== "fixed")
    .slice(0, 6)
    .map((a) => ({ label: `${a.rule} · ${a.where} · ${STATUS_LABEL[a.status]}`, more: a.note }));
  if (!items.length) return [];
  return [{ tone: "bad", who: "reporter", kicker: "What went wrong", big: String(items.length), unit: items.length === 1 ? "issue to look at" : "issues to look at", line: "Tap a problem to read its note.", speech: "No hiding the failures.", items }];
}

function badgesCard(model) {
  const earned = badges(model);
  if (!earned.length) return [];
  return [{ tone: "intro", who: "crew", kicker: "Badges", big: String(earned.length), unit: earned.length === 1 ? "badge, from facts" : "badges, from facts", line: "Each badge is true of tonight's state files.", speech: "Earned, not handed out.", badges: earned }];
}

function sourceLabel(model) {
  return model.source === "local" ? "local demo list" : "SonarQube scan";
}

function fixerCard(model) {
  const c = model.counts;
  if (!c.picked) {
    return {
      tone: c.needsHuman ? "warn" : "ok",
      who: "fixer",
      kicker: "The Fixer",
      big: "0",
      unit: "issues picked",
      line: "I picked nothing to fix tonight.",
      speech: c.needsHuman ? "A human still has to decide." : "Nothing was waiting on me."
    };
  }
  const bad = c.failed + c.interrupted + c.pending;
  return {
    tone: bad ? "bad" : c.fixed ? "ok" : "warn",
    who: "fixer",
    kicker: "The Fixer",
    big: String(c.fixed),
    unit: "fixed with the gate OK",
    line: `I picked ${c.picked}. Failed: ${c.failed}.`,
    speech: model.nothingEdited ? "Dry run: nothing was edited." : "Check git diff."
  };
}

function troubleCard(model) {
  const c = model.counts;
  const trouble = troubleOf(c);
  if (!trouble) {
    return {
      tone: "ok",
      who: "reporter",
      kicker: "Trouble first",
      big: "0",
      unit: "open items",
      line: "No failures or open items are recorded in the state files.",
      speech: "The state files show a quiet board."
    };
  }
  const bits = [
    c.failed && plural(c.failed, "failure"),
    c.interrupted && `${c.interrupted} interrupted`,
    c.pending && `${c.pending} waiting on the gate`,
    c.needsHuman && `${c.needsHuman} need a human`
  ].filter(Boolean);
  return {
    tone: "bad",
    who: "reporter",
    kicker: "Trouble first",
    big: String(trouble),
    unit: trouble === 1 ? "item needs a look" : "items need a look",
    line: bits.join(" · "),
    speech: "I lead with what went wrong."
  };
}

function nightCard(model) {
  const stops = model.timeline.filter((t) => t.kind === "stop").length;
  const resumes = model.timeline.filter((t) => t.kind === "resume").length;
  if (!stops && !resumes) {
    return {
      tone: "ok",
      who: "omega",
      kicker: "The night",
      big: "1",
      unit: "straight run",
      line: "No stop was recorded. The shift ran straight through.",
      speech: "Progress stayed on disk the whole way."
    };
  }
  return {
    tone: "warn",
    who: "omega",
    kicker: "Plot twist",
    big: String(stops),
    unit: stops === 1 ? "stop" : "stops",
    line: `${plural(stops, "stop")}, ${plural(resumes, "resume")}. Progress was on disk, so we carried on.`,
    speech: "A kill does not erase the night."
  };
}

export function buildCards(model) {
  const c = model.counts;
  const local = model.source === "local" ? " These are local demo issues, not a real SonarQube scan." : "";
  return [
    {
      tone: "intro",
      who: "crew",
      kicker: "Night Shift Recap",
      big: nightTitle(model),
      unit: model.mode.label,
      line: `A comic of the shift. Source: ${sourceLabel(model)}.${local}`,
      speech: "Tap through the night, one panel at a time."
    },
    {
      tone: "scan",
      who: "scanner",
      kicker: "The Scanner",
      big: String(c.found),
      unit: c.found === 1 ? "issue found" : "issues found",
      line: `I found ${plural(c.found, "issue")}.${local}`,
      speech: c.found ? "The board was not empty." : "I found nothing open."
    },
    fixerCard(model),
    troubleCard(model),
    ...itemsCard(model),
    nightCard(model),
    ...badgesCard(model),
    {
      tone: model.merge.ready ? "ok" : "bad",
      who: "reporter",
      kicker: "Merge desk",
      big: model.merge.ready ? "Yes" : "No",
      unit: "merge-ready",
      line: model.merge.ready
        ? "The quality gate is OK and the fixed issues are closed. Nothing is auto-merged."
        : `${model.merge.note}. Nothing is auto-merged.`,
      speech: "Nothing ships unless the gate says so."
    },
    {
      tone: "poster",
      who: "crew",
      kicker: "That's the night",
      big: model.nothingEdited ? "Dry run" : model.mode.label,
      unit: "honest recap",
      line: `${c.found} found · ${c.picked} picked · ${c.fixed} fixed · ${c.failed} failed · ${c.needsHuman} human · merge ${model.merge.ready ? "yes" : "no"}`,
      speech: "Same numbers as the dashboard.",
      summary: buildSummary(model)
    }
  ];
}

const FACE = {
  scanner: `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="#f4d7a3" stroke="#1a1208" stroke-width="4"/><circle cx="44" cy="54" r="7" fill="#1a1208"/><circle cx="76" cy="54" r="7" fill="#1a1208"/><rect x="34" y="40" width="52" height="10" rx="4" fill="#1a1208"/><circle cx="44" cy="45" r="8" fill="none" stroke="#7ad7ff" stroke-width="3"/><circle cx="76" cy="45" r="8" fill="none" stroke="#7ad7ff" stroke-width="3"/><path d="M42 78c8 10 28 10 36 0" fill="none" stroke="#1a1208" stroke-width="4" stroke-linecap="round"/></svg>`,
  fixer: `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="#f4d7a3" stroke="#1a1208" stroke-width="4"/><circle cx="44" cy="54" r="7" fill="#1a1208"/><circle cx="76" cy="54" r="7" fill="#1a1208"/><path d="M40 28h40l-6 14H46z" fill="#ffb703" stroke="#1a1208" stroke-width="3"/><path d="M38 80c10-8 34-8 44 0" fill="none" stroke="#1a1208" stroke-width="4" stroke-linecap="round"/><rect x="86" y="70" width="18" height="8" rx="2" transform="rotate(35 86 70)" fill="#8a8f98" stroke="#1a1208" stroke-width="2"/></svg>`,
  reporter: `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="#f4d7a3" stroke="#1a1208" stroke-width="4"/><circle cx="44" cy="54" r="7" fill="#1a1208"/><circle cx="76" cy="54" r="7" fill="#1a1208"/><rect x="38" y="28" width="44" height="12" rx="3" fill="#222" /><path d="M46 80h28" stroke="#1a1208" stroke-width="4" stroke-linecap="round"/><rect x="78" y="68" width="22" height="28" rx="2" fill="#fff6d8" stroke="#1a1208" stroke-width="3"/></svg>`,
  omega: `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="46" fill="#d9d4ff" stroke="#1a1208" stroke-width="4"/><circle cx="44" cy="54" r="7" fill="#1a1208"/><circle cx="76" cy="54" r="7" fill="#1a1208"/><path d="M36 36c10-16 38-16 48 0" fill="none" stroke="#5b4bdb" stroke-width="5"/><circle cx="60" cy="78" r="10" fill="none" stroke="#1a1208" stroke-width="4"/><path d="M60 78v-6" stroke="#1a1208" stroke-width="3" stroke-linecap="round"/></svg>`,
  crew: `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="38" cy="62" r="26" fill="#f4d7a3" stroke="#1a1208" stroke-width="3"/><circle cx="82" cy="62" r="26" fill="#f4d7a3" stroke="#1a1208" stroke-width="3"/><circle cx="60" cy="46" r="28" fill="#d9d4ff" stroke="#1a1208" stroke-width="3"/><circle cx="50" cy="44" r="4" fill="#1a1208"/><circle cx="70" cy="44" r="4" fill="#1a1208"/><path d="M50 56c6 6 14 6 20 0" fill="none" stroke="#1a1208" stroke-width="3" stroke-linecap="round"/></svg>`
};

const CSS = `
:root{--ink:#1a1208;--paper:#fff6d8}
*{box-sizing:border-box}html,body{margin:0;height:100%;background:#0b0a12;color:var(--ink);font:16px/1.35 "Trebuchet MS",ui-sans-serif,system-ui,sans-serif}
body{display:flex;align-items:center;justify-content:center}
.stage{position:relative;width:min(430px,100vw);height:min(880px,100vh);overflow:hidden;background:#111;box-shadow:0 0 0 3px #1a1208;container-type:size}
.slide{position:absolute;inset:0;padding:clamp(28px,8cqh,52px) 18px 44px;display:flex;flex-direction:column;gap:clamp(6px,1.4cqh,10px);overflow:hidden;background:
  radial-gradient(circle at 20% 20%,#ffffff55 0 2px,transparent 3px) 0 0/14px 14px,
  linear-gradient(160deg,var(--a),var(--b))}
html.story .slide{display:none}html.story .slide.show{display:flex}
.intro{--a:#6d4aff;--b:#ff4d8d;color:#fff}.scan{--a:#0b6e8a;--b:#19c3b1;color:#06242c}
.ok{--a:#0f7a4f;--b:#3ddc97;color:#062116}.warn{--a:#c98400;--b:#ffd166;color:#2a1c00}
.bad{--a:#9b1d2c;--b:#ff7a45;color:#2a0808}.poster{--a:#14121f;--b:#2b2450;color:#f6f3ea}
.bars{position:absolute;top:12px;left:12px;right:12px;display:flex;gap:4px;z-index:4}
.bars i{flex:1;height:4px;border-radius:99px;background:linear-gradient(90deg,#fff var(--p,0%),#ffffff55 var(--p,0%));border:1px solid #1a120833}
.meta{position:absolute;top:24px;left:16px;right:80px;z-index:4;font-size:11px;letter-spacing:.04em;opacity:.8}
.kicker{margin-top:clamp(8px,2.4cqh,18px);letter-spacing:.16em;text-transform:uppercase;font-size:12px;font-weight:800}
.face{width:min(92px,16cqh);height:min(92px,16cqh);filter:drop-shadow(3px 3px 0 #1a1208)}
.bubble{background:var(--paper);color:var(--ink);border:3px solid var(--ink);border-radius:18px 18px 18px 4px;padding:10px 12px;box-shadow:4px 4px 0 #1a1208;max-width:92%}
.bubble p{margin:0}
.panel{margin-top:auto;background:#fffdf6;color:var(--ink);border:4px solid var(--ink);border-radius:8px;padding:clamp(8px,2cqh,14px) 14px 12px;box-shadow:6px 6px 0 #1a1208}
.big{font-size:clamp(28px,12cqh,72px);line-height:.92;font-weight:900;margin:0;overflow-wrap:anywhere}
.big.long{font-size:clamp(22px,7cqh,44px);line-height:1.05}
.unit{font-size:clamp(16px,2.8cqh,20px);font-weight:800;margin-top:4px}
.line{margin:8px 0 0;font-size:clamp(13px,2.2cqh,15px)}
.poster .face{width:min(64px,12cqh);height:min(64px,12cqh)}
.poster .line{font-size:13px}
.nav{position:absolute;inset:0;display:flex;z-index:3}
.nav button{border:0;background:transparent;cursor:pointer}
.nav .prev{flex:0 0 32%}.nav .next{flex:1}
.hint{position:absolute;left:0;right:0;bottom:14px;text-align:center;font-size:12px;z-index:4;color:#fff;text-shadow:0 1px 0 #0008;pointer-events:none}
html:not(.story) .stage{height:auto;overflow:visible}
html:not(.story) .slide{position:relative;min-height:100vh;padding-bottom:24px;overflow:visible}
html:not(.story) .nav,html:not(.story) .bars,html:not(.story) .hint,html:not(.story) .play{display:none}
.play{position:absolute;top:26px;right:14px;z-index:6;border:2px solid #1a1208;border-radius:12px;background:#fff6d8;color:#1a1208;font:700 11px inherit;padding:2px 10px;cursor:pointer}
.list{list-style:none;margin:10px 0 0;padding:0;max-height:30cqh;overflow:auto}.list li{margin:6px 0}
.item,.copy,.replay,.badge{position:relative;z-index:5;font:700 13px/1.3 inherit}
.item{width:100%;text-align:left;background:#fff6d8;color:var(--ink);border:2px solid var(--ink);border-radius:8px;padding:6px 10px;cursor:pointer}
.more{position:relative;z-index:5;background:#1a1208;color:#fff6d8;border-radius:6px;padding:6px 10px;margin-top:4px;font-size:13px}
.badge{list-style:none;background:#fff6d8;border:2px solid var(--ink);border-radius:8px;padding:6px 10px}
.actions{display:flex;gap:8px;margin-top:10px}.copy,.replay{background:#1a1208;color:#fff6d8;border:0;border-radius:20px;padding:8px 16px;cursor:pointer}
.copied{position:relative;z-index:5;font-size:12px;min-height:1.4em;margin-top:4px}
.bars i{cursor:pointer}
.slide.show .face{animation:pop .5s ease-out}
.slide.show .bubble{animation:rise .5s .1s ease-out both}
.slide.show .panel{animation:rise .5s .2s ease-out both}
@keyframes pop{from{transform:scale(.5) rotate(-12deg);opacity:0}to{transform:none;opacity:1}}
@keyframes rise{from{transform:translateY(18px);opacity:0}to{transform:none;opacity:1}}
@media (prefers-reduced-motion:reduce){.slide.show .face,.slide.show .bubble,.slide.show .panel{animation:none}}
`;

const SCRIPT = `
document.documentElement.classList.add("story");
const slides=[...document.querySelectorAll(".slide")];
const bars=[...document.querySelectorAll(".bars i")];
const hint=document.querySelector(".hint");
const playBtn=document.querySelector(".play");
const DURATION=7000,TICK=100;
let i=0,elapsed=0,heldAt=0,resume=false;
let paused=matchMedia("(prefers-reduced-motion: reduce)").matches;
const label=()=>{playBtn.textContent=paused?"Play":"Pause"};
function countUp(slide){
  const el=slide.querySelector(".big");
  if(!el||!el.dataset.n) return;
  const target=Number(el.dataset.n),t0=Date.now();
  const timer=setInterval(()=>{
    const t=Math.min(1,(Date.now()-t0)/700);
    el.textContent=String(Math.round(target*t));
    if(t===1) clearInterval(timer);
  },30);
}
function show(n){
  i=Math.max(0,Math.min(slides.length-1,n));
  elapsed=0;
  slides.forEach((s,idx)=>s.classList.toggle("show",idx===i));
  bars.forEach((b,idx)=>b.style.setProperty("--p",idx<i?"100%":"0%"));
  hint.textContent=i===slides.length-1?"End of the recap. Tap left to go back, or replay.":"Tap right or swipe for the next panel. Hold to pause.";
  countUp(slides[i]);
}
function step(){
  if(paused) return;
  elapsed+=TICK;
  bars[i].style.setProperty("--p",Math.min(100,elapsed*100/DURATION)+"%");
  if(elapsed>=DURATION&&i<slides.length-1) show(i+1);
}
function press(){heldAt=Date.now();resume=!paused;paused=true;label()}
function release(delta,cancelled){
  const quick=Date.now()-heldAt<250;
  heldAt=0;
  if(resume) paused=false;
  resume=false;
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
function copySummary(btn){
  const out=btn.closest(".slide").querySelector(".copied");
  const failed="Could not copy here; select the text on the dashboard instead.";
  if(!navigator.clipboard){out.textContent=failed;return}
  navigator.clipboard.writeText(btn.dataset.summary).then(()=>{out.textContent="Copied to your clipboard. Nothing was sent."},()=>{out.textContent=failed});
}
document.querySelector(".stage").addEventListener("click",(e)=>{
  const item=e.target.closest(".item"),copy=e.target.closest(".copy");
  if(item){
    const more=item.nextElementSibling;
    more.hidden=!more.hidden;
    item.setAttribute("aria-expanded",String(!more.hidden));
    paused=true;label();
  } else if(copy) copySummary(copy);
  else if(e.target.closest(".replay")){paused=false;label();show(0)}
});
document.addEventListener("keydown",(e)=>{
  if(e.key==="ArrowRight"||e.key===" "){e.preventDefault();show(i+1)}
  if(e.key==="ArrowLeft") show(i-1);
  if(e.key==="p"){paused=!paused;label()}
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
label();
show(0);
setInterval(step,TICK);
`;

function extras(k) {
  if (k.items) return `<ul class="list">${k.items.map((i) => `<li><button class="item" type="button" aria-expanded="false">${esc(i.label)}</button><div class="more" hidden>${esc(i.more)}</div></li>`).join("")}</ul>`;
  if (k.badges) return `<ul class="list">${k.badges.map((b) => `<li class="badge">${esc(b)}</li>`).join("")}</ul>`;
  if (k.summary) return `<div class="actions"><button class="copy" type="button" data-summary="${esc(k.summary)}">Copy summary</button><button class="replay" type="button">Replay</button></div><div class="copied" role="status"></div>`;
  return "";
}

export function renderComic(model) {
  const cards = buildCards(model);
  const bars = cards.map(() => "<i></i>").join("");
  const body = cards.map((k) => {
    const long = String(k.big).length > 4 ? " long" : "";
    return `<section class="slide ${esc(k.tone)}">
<div class="kicker">${esc(k.kicker)}</div>
<div class="face">${FACE[k.who] ?? FACE.crew}</div>
<div class="bubble"><p>${esc(k.speech)}</p></div>
<div class="panel"><div class="big${long}"${/^\d+$/.test(k.big) ? ` data-n="${k.big}"` : ""}>${esc(k.big)}</div><div class="unit">${esc(k.unit)}</div><p class="line">${esc(k.line)}</p>${extras(k)}</div>
</section>`;
  }).join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift Recap ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body>
<main class="stage">
<div class="meta">Shift ${esc(model.shift.id)} · comic recap · tap to continue</div>
<div class="bars">${bars}</div><button class="play" type="button">Pause</button>
${body}
<div class="nav"><button class="prev" type="button" aria-label="Previous panel"></button><button class="next" type="button" aria-label="Next panel"></button></div>
<div class="hint">Tap right or swipe for the next panel</div>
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
