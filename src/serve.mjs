// Morning-report web server for Render. A web service must stay up and listen on 0.0.0.0:$PORT.
// This serves the committed files in reports/ and never runs a night shift, so a restart cannot re-post chat.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { DIRS } from "./config.mjs";

const ROOT = resolve(DIRS.reports);
const PORT = Number.parseInt(process.env.PORT ?? "", 10) || (process.env.RENDER === "true" ? 10000 : 8080);
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".m4a": "audio/mp4",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png"
};

const LINKS = [
  ["workflow.html", "Interactive workflow", "Click through a real night and the pull-the-plug test, stage by stage."],
  ["morning-dashboard.html", "Morning dashboard", "Issues, quality gate, pipeline steps and timeline for the last shift."],
  ["morning-comic.html", "Night recap", "The shift told as a short illustrated story."],
  ["morning-report.md", "Morning report", "The full written report, in Markdown."],
  ["morning-digest.txt", "Email digest", "The plain-text summary meant for email."],
  ["morning-voice.txt", "Voice note script", "What the Scanner, Fixer and Reporter each say."],
  ["morning-voice.m4a", "Voice note audio", "The spoken version of the script."],
  ["morning-intelligence.html", "Platform intelligence", "Findings from the platform agents."]
];

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// The shift id is the first line of the committed report, e.g. "# Morning report: shift 2026-12-22T02-16-50-184Z".
function lastShift() {
  try {
    const first = readFileSync(join(ROOT, "morning-report.md"), "utf8").split("\n", 1)[0];
    const m = first.match(/shift (\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/);
    if (!m) return "";
    const day = new Date(`${m[1]}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return `${day} · ${m[2]}:${m[3]} UTC`;
  } catch {
    return "";
  }
}

function landing() {
  const items = LINKS.filter(([file]) => existsSync(join(ROOT, file)))
    .map(([file, label, note]) => `<li><a class="card" href="/${esc(file)}"><b>${esc(label)}</b><span>${esc(note)}</span></a></li>`)
    .join("");
  const shift = lastShift();
  const audio = existsSync(join(ROOT, "morning-voice.m4a"))
    ? `<section class="voice"><p class="label">Voice note</p><audio controls preload="metadata" src="/morning-voice.m4a">This browser cannot play the voice note.</audio></section>`
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift morning reports</title>
<style>
:root{--ink:#f3f1ea;--muted:#b7b3c7;--line:#ffffff18;--gold:#e0b84a;--night:#07060d}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;color:var(--ink);font:16px/1.5 "Avenir Next","Segoe UI",ui-sans-serif,system-ui,sans-serif;background:radial-gradient(1px 1px at 12% 18%,#fff8 0,transparent 100%),radial-gradient(1px 1px at 78% 12%,#fff6 0,transparent 100%),radial-gradient(1px 1px at 64% 72%,#fff5 0,transparent 100%),radial-gradient(1.5px 1.5px at 30% 80%,#fff4 0,transparent 100%),linear-gradient(180deg,#12081c,#07060d 42%,#05040a);background-color:var(--night)}
main{max-width:720px;margin:0 auto;padding:48px 20px 64px}
.kicker{margin:0;color:var(--gold);font:700 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.12em;text-transform:uppercase}
h1{margin:10px 0 8px;font-size:clamp(28px,5vw,40px);line-height:1.1}
.lead{margin:0 0 28px;color:var(--muted)}
.voice{margin:0 0 24px;padding:14px 16px;border:1px solid #e0b84a44;border-radius:12px;background:#1a1408}
.voice .label{margin:0 0 10px;color:var(--gold);font:700 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.1em;text-transform:uppercase}
.voice audio{display:block;width:100%;height:36px}
ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin:0;padding:0;list-style:none}
.card{display:flex;flex-direction:column;gap:4px;height:100%;padding:16px;border:1px solid var(--line);border-radius:12px;background:#ffffff08;color:var(--ink);text-decoration:none;transition:border-color .15s,background .15s}
.card b{font-size:17px}
.card span{color:var(--muted);font-size:14px}
.card:hover,.card:focus-visible{border-color:var(--gold);background:#e0b84a12;outline:none}
.foot{margin-top:32px;color:var(--muted);font-size:13px}
</style></head>
<body><main>
<p class="kicker">Night Shift${shift ? ` · ${esc(shift)}` : ""}</p>
<h1>Morning reports</h1>
<p class="lead">What the agents found and fixed overnight. These are the last reports committed to the repo.</p>
${audio}
<ul>${items || "<li>No reports are in this deploy yet.</li>"}</ul>
<p class="foot">This page only shows saved reports. It does not run a night shift or re-scan SonarQube, and nothing is auto-merged.</p>
</main></body></html>`;
}

function safeFile(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const relative = decoded.replace(/^\/+/, "");
  if (!relative || relative.endsWith("/")) return null;
  const file = resolve(ROOT, relative);
  if (file !== ROOT && !file.startsWith(ROOT + sep)) return null;
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return file;
}

const server = createServer((req, res) => {
  const path = new URL(req.url ?? "/", "https://nightshift.local").pathname;
  if (path === "/health") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    res.end("ok");
    return;
  }
  if (path === "/") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(landing());
    return;
  }
  const file = safeFile(path);
  if (!file) {
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
  createReadStream(file).pipe(res);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Night Shift reports listening on 0.0.0.0:${PORT}`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
