// Morning-report web server for Render. A web service must stay up and listen on 0.0.0.0:$PORT.
// This serves the committed files in reports/ and never runs a night shift, so a restart cannot re-post chat.
import { createReadStream, existsSync, statSync } from "node:fs";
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
  ".json": "application/json; charset=utf-8"
};

const LINKS = [
  ["morning-dashboard.html", "Morning dashboard"],
  ["morning-comic.html", "Comic recap"],
  ["morning-report.md", "Morning report"],
  ["morning-digest.txt", "Email digest"],
  ["morning-voice.txt", "Voice note script"],
  ["morning-voice.m4a", "Voice note audio"],
  ["morning-intelligence.html", "Platform intelligence"]
];

const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

function landing() {
  const items = LINKS.filter(([file]) => existsSync(join(ROOT, file)))
    .map(([file, label]) => `<li><a href="/${esc(file)}">${esc(label)}</a></li>`)
    .join("");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Night Shift morning reports</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#0b0a12;color:#f6f3ea}
main{max-width:640px;margin:0 auto;padding:32px 20px}
a{color:#7CFFB2} li{margin:8px 0} p{color:#b7b3c7}
</style></head>
<body><main>
<h1>Night Shift morning reports</h1>
<p>These are the last reports committed to the repo. This web service does not run a night shift.</p>
${existsSync(join(ROOT, "morning-voice.m4a")) ? `<p>Voice note</p><audio controls preload="metadata" src="/morning-voice.m4a">This browser cannot play the voice note.</audio>` : ""}
<ul>${items || "<li>No reports are in this deploy yet.</li>"}</ul>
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
