// Four-panel comic recap of the night, as one static HTML file (inline CSS and SVG, no script, no network).
// Every panel is a fixed sentence filled with counts from the report model. No issue text, URLs or tokens, and the
// mood of a panel follows the numbers: a failure is never drawn as a win.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FILES } from "./config.mjs";
import { esc } from "./dashboard.mjs";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function fixerLine(model) {
  const c = model.counts;
  if (!c.picked) return { mood: "ok", text: "I picked nothing to fix tonight." };
  const bad = c.failed + c.interrupted;
  const text = `I picked ${c.picked}. Fixed with the gate OK: ${c.fixed}. Failed: ${c.failed}. ${model.nothingEdited ? "Dry run: nothing was edited." : "Check git diff."}`;
  return { mood: bad || c.pending ? "sad" : "ok", text };
}

function nightLine(model) {
  const stops = model.timeline.filter((t) => t.kind === "stop").length;
  const resumes = model.timeline.filter((t) => t.kind === "resume").length;
  if (!stops && !resumes) return { mood: "ok", who: "Night", text: "No stop was recorded. The shift ran straight through." };
  return { mood: "ok", who: "Omega", text: `${plural(stops, "stop")}, ${plural(resumes, "resume")}. Progress was on disk, so we carried on.` };
}

function endLine(model) {
  const c = model.counts;
  const trouble = c.failed + c.interrupted + c.pending + c.needsHuman;
  const text = `Merge-ready: ${model.merge.ready ? "yes" : "no"}. ${trouble ? `${plural(trouble, "item")} need a look.` : "Nothing else is open."} Nothing is auto-merged.`;
  return { mood: model.merge.ready && !trouble ? "ok" : "sad", text };
}

export function buildPanels(model) {
  const local = model.source === "local" ? " These are local demo issues, not a real SonarQube scan." : "";
  return [
    { who: "Scanner", mood: "ok", text: `I found ${plural(model.counts.found, "issue")}.${local}` },
    { who: "Fixer", ...fixerLine(model) },
    { who: "Omega", ...nightLine(model) },
    { who: "Reporter", ...endLine(model) }
  ];
}

const CSS = `
body{font:16px/1.4 "Comic Sans MS","Marker Felt",system-ui,sans-serif;margin:0;background:#f5f6f8;color:#1c2024}
main{max-width:960px;margin:0 auto;padding:20px}h1{font-size:22px;margin:0 0 12px}
.strip{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.panel{background:#fff;border:3px solid #1c2024;border-radius:4px;padding:10px;display:flex;flex-direction:column;gap:8px}
.bubble{border:2px solid #1c2024;border-radius:12px;padding:8px;background:#fffbe6;min-height:90px}
.who{font-weight:bold;text-align:center}.meta{color:#555;font-size:13px}
svg{width:72px;height:72px;align-self:center}
`;

function face(mood) {
  const mouth = mood === "sad" ? "M24 52 Q36 42 48 52" : "M24 46 Q36 58 48 46";
  const fill = mood === "sad" ? "#f6c1c1" : "#cdeccf";
  return `<svg viewBox="0 0 72 72" role="img" aria-label="${mood === "sad" ? "worried" : "calm"} face"><circle cx="36" cy="36" r="30" fill="${fill}" stroke="#1c2024" stroke-width="3"/><circle cx="26" cy="30" r="3.5"/><circle cx="46" cy="30" r="3.5"/><path d="${mouth}" fill="none" stroke="#1c2024" stroke-width="3" stroke-linecap="round"/></svg>`;
}

export function renderComic(model) {
  const panels = buildPanels(model)
    .map((p) => `<div class="panel"><div class="bubble">${esc(p.text)}</div>${face(p.mood)}<div class="who">${esc(p.who)}</div></div>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift comic ${esc(model.shift.id)}</title><style>${CSS}</style></head>
<body><main>
<h1>The night in four panels</h1>
<div class="strip">${panels}</div>
<p class="meta">Shift ${esc(model.shift.id)} (${esc(model.mode.label)}). Drawn from the same state files as the dashboard; the numbers are real, the faces are just faces.</p>
</main></body></html>
`;
}

/** Writes the comic to disk. Returns { file, line }; line is the honest note for the reports. */
export function writeComic(model) {
  mkdirSync(dirname(FILES.comic), { recursive: true });
  writeFileSync(FILES.comic, renderComic(model));
  return { file: FILES.comic, line: "Comic recap was written to disk; it was not sent anywhere." };
}
