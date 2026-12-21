// Solved-alert test: only a truly fixed issue sends an alert, to every configured channel, once. Uses a scratch folder and
// local HTTP servers; every real webhook and key is removed first.
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "nightshift-solved-"));
process.env.NIGHTSHIFT_ROOT = root;
for (const name of ["SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "RESEND_API_KEY", "DIGEST_EMAIL_TO", "DIGEST_EMAIL_FROM", "SONAR_TOKEN"]) delete process.env[name];

const { FILES } = await import("../src/config.mjs");
const { notifySolved } = await import("../src/solved.mjs");
const { writeJson } = await import("../src/store.mjs");

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) failures += 1;
};
const posts = [];
let status = 204;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => { posts.push({ url: req.url, body }); res.statusCode = status; res.end(); });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const fix = (key, st) => ({ key, rule: "js:S1", file: `src/${key}.js`, line: 3, status: st });
const fixesFile = () => JSON.parse(readFileSync(FILES.fixes, "utf8"));
mkdirSync(join(root, "state"), { recursive: true });
writeJson(FILES.shift, { runId: "shift-x" });
writeJson(FILES.fixes, { a: fix("a", "fixed"), b: fix("b", "failed"), c: fix("c", "edited_pending_gate"), d: fix("d", "dry_run") });

check((await notifySolved()) === "", "no channel configured: nothing is sent and no delivery is claimed");
check(!fixesFile().a.notifiedAt, "and the fix is not marked as notified");

process.env.SLACK_WEBHOOK_URL = `${base}/slack`;
process.env.DISCORD_WEBHOOK_URL = `${base}/discord`;
process.env.GOOGLE_CHAT_WEBHOOK_URL = `${base}/gchat`;
const line = await notifySolved();
check(posts.map((p) => p.url).sort((a, b) => a.localeCompare(b)).join() === "/discord,/gchat,/slack", "one alert each to Slack, Discord and Google Chat");
check(posts.every((p) => /Solved: js:S1 at src\/a\.js:3/.test(p.body) && !/src\/[bcd]\.js/.test(p.body)), "the alerts name only the fixed issue, not failed, pending or dry-run ones");
check(/sent to Slack, Discord, Google Chat/.test(line) && Boolean(fixesFile().a.notifiedAt) && !fixesFile().b.notifiedAt, "the report line says where it went, and only the fixed issue is marked notified");

posts.length = 0;
await notifySolved();
check(posts.length === 0, "a second report step does not send the same alert again");

writeJson(FILES.fixes, { e: fix("e", "fixed") });
status = 500;
const failed = await notifySolved();
check(/NOT delivered to Slack, Discord, Google Chat/.test(failed) && !fixesFile().e.notifiedAt, "HTTP 500: reported as NOT delivered and not marked notified, so it is retried");
check(!failed.includes(base), "the webhook URL is not in the report line");
status = 204;
posts.length = 0;
await notifySolved();
check(posts.length === 3 && Boolean(fixesFile().e.notifiedAt), "the retry later sends it and marks it notified");

server.close();
rmSync(root, { recursive: true, force: true });
console.log(failures ? `solved test FAILED (${failures})` : "solved test passed");
process.exit(failures ? 1 : 0);
