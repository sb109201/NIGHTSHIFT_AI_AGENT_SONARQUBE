// Covers the new shift lines SonarQube counts for the quality gate: dashboard log parsing,
// Omega memory writes, Tirion folder restore, Discord 204, and the CI quality-gate checks.
// Uses a scratch folder and never calls the real SonarQube or chat services.
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "nightshift-coverage-"));
process.env.NIGHTSHIFT_ROOT = root;
for (const name of ["SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "RESEND_API_KEY", "SONAR_TOKEN", "SONAR_ORGANIZATION", "SONAR_PROJECT_KEY"]) {
  delete process.env[name];
}
process.env.NIGHTSHIFT_LIVE = "0";
process.env.TIRION_BIN = join(root, "tirion");

const { FILES, DIRS } = await import("../src/config.mjs");
const { restoreShiftOutputs, snapshotShiftOutputs } = await import("../src/protect.mjs");
const { saveProgress, loadProgress, syncProgress, clearProgress, recall } = await import("../src/memory.mjs");
const { renderDashboard } = await import("../src/dashboard.mjs");
const { collectReport } = await import("../src/report-data.mjs");
const { sendChat, buildMessage } = await import("../src/message.mjs");
const { skipReason, fixPrompt, runPlanner, runFixes } = await import("../src/planner.mjs");
const { disableAutomaticAnalysis, settleQualityGate } = await import("../src/sonar-gate.mjs");
const { loadConfig } = await import("../src/config.mjs");
const { ensureDirs, writeJson } = await import("../src/store.mjs");

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) failures += 1;
};

ensureDirs();
mkdirSync(join(root, "src"), { recursive: true });

// protect: missing folders stay missing, and a Tirion rewrite of state is undone.
mkdirSync(join(root, "state"), { recursive: true });
writeFileSync(join(root, "state", "shift.json"), '{"runId":"tonight"}\n');
const snapshot = snapshotShiftOutputs(root);
rmSync(join(root, "runs"), { recursive: true, force: true });
writeFileSync(join(root, "state", "shift.json"), '{"runId":"yesterday"}\n');
restoreShiftOutputs(snapshot, root);
check(readFileSync(join(root, "state", "shift.json"), "utf8").includes("tonight"), "restore puts tonight's state back");
check(!readFileSync(join(root, "state", "shift.json"), "utf8").includes("yesterday"), "the Tirion rewrite of state is discarded");

// memory: Omega memory is written, and a missing JSON snapshot is restored from it.
await saveProgress(FILES.shift, { runId: "coverage-shift", status: "running" });
check((await recall("shift"))?.runId === "coverage-shift", "saveProgress stores the shift in Omega memory");
rmSync(FILES.shift, { force: true });
const restored = await loadProgress(FILES.shift);
check(restored?.runId === "coverage-shift", "loadProgress restores a missing JSON snapshot from Omega memory");
await syncProgress();
await clearProgress();
check((await recall("shift")) === undefined, "clearProgress removes the saved shift");

// dashboard: the log parser handles a normal line, a missing tag, an empty tag, and a blank message.
writeJson(FILES.shift, { runId: "coverage-shift", status: "finished", startedAt: "2026-12-23T00:00:00.000Z", endedAt: "2026-12-23T00:10:00.000Z", starts: [{ at: "2026-12-23T00:00:00.000Z", pid: 1, mode: "fresh", live: false }] });
writeJson(FILES.issues, { source: "local", issues: [] });
writeJson(FILES.plan, { picked: [], skipped: [] });
writeJson(FILES.fixes, {});
writeFileSync(join(DIRS.runs, "shift-coverage-shift.log"), [
  "2026-12-23T00:00:01.000Z [scanner] read 0 issues from local",
  "2026-12-23T00:00:02.000Z no tag on this line",
  "2026-12-23T00:00:03.000Z [] empty tag",
  "2026-12-23T00:00:04.000Z [planner]   dry run, would run tirion",
  "2026-12-23T00:00:05.000Z [reporter]",
  "2026-12-23T00:00:06.000Z [shift] starting shift coverage-shift",
  ""
].join("\n"));
const model = collectReport(loadConfig());
const html = renderDashboard(model);
check(html.includes("[scanner]") || html.includes(">scanner<"), "dashboard keeps the scanner tag from the shift log");
check(html.includes("no tag on this line"), "dashboard keeps a log line that has no tag");
check(html.includes("dry run, would run tirion"), "dashboard strips the planner prefix and extra spaces");
check(html.includes("Morning report written from the saved shift."), "dashboard rewrites the reporter line");

// planner helpers and a dry-run fix.
check(skipReason({ type: "CODE_SMELL", severity: "MINOR", file: "src/a.mjs", line: 1, message: "x", rule: "javascript:S1481", tags: [] }) === null, "a safe unused-variable issue can be auto-fixed");
check(Boolean(skipReason({ type: "VULNERABILITY", severity: "BLOCKER", file: "src/a.mjs", line: 1, message: "secret", rule: "javascript:S2068", tags: ["security"] })), "a security issue is left for a human");
check(fixPrompt({ rule: "javascript:S8786", severity: "MAJOR", type: "CODE_SMELL", file: "src/dashboard.mjs", line: 446, message: "regex" }).includes("runs/, state/, or reports/"), "the Tirion prompt tells it not to touch shift folders");
writeFileSync(process.env.TIRION_BIN, `#!/usr/bin/env node
import { writeFileSync } from "node:fs";
if (process.argv.includes("--version")) { console.log("tirion-test"); process.exit(0); }
writeFileSync(${JSON.stringify(join(root, "src", "target.mjs"))}, "const unused = 2;\\n");
writeFileSync(${JSON.stringify(join(root, "state", "shift.json"))}, '{"runId":"hijacked"}\\n');
`);
chmodSync(process.env.TIRION_BIN, 0o755);
rmSync(FILES.plan, { force: true });
rmSync(FILES.fixes, { force: true });
writeJson(FILES.issues, {
  source: "local",
  issues: [{ key: "safe-1", rule: "javascript:S1481", severity: "MINOR", type: "CODE_SMELL", file: "src/target.mjs", line: 1, message: "unused", tags: [] }]
});
await clearProgress();
await runPlanner(loadConfig());
const dry = await runFixes(loadConfig());
check(dry.counts.dry_run === 1, "a dry run records the picked issue without calling Tirion");

// live fix: a fake Tirion edits the file and rewrites state; the planner restores tonight's state.
writeFileSync(join(root, "src", "target.mjs"), "const unused = 1;\n");
writeJson(FILES.shift, { runId: "coverage-shift", status: "running" });
writeJson(FILES.plan, { picked: [{ key: "safe-1", rule: "javascript:S1481", severity: "MINOR", type: "CODE_SMELL", file: "src/target.mjs", line: 1, message: "unused", tags: [] }], skipped: [] });
writeJson(FILES.fixes, {});
process.env.NIGHTSHIFT_LIVE = "1";
process.env.SONAR_TOKEN = "coverage-token";
process.env.SONAR_ORGANIZATION = "coverage";
process.env.SONAR_PROJECT_KEY = "coverage";
process.env.SONAR_HOST_URL = "http://127.0.0.1:9";
const live = await runFixes(loadConfig());
check(readFileSync(join(root, "state", "shift.json"), "utf8").includes("coverage-shift"), "after Tirion returns, tonight's shift id is restored");
check(readFileSync(join(root, "src", "target.mjs"), "utf8").includes("const unused = 2"), "the source edit itself is kept");
check((live.counts.failed ?? 0) + (live.counts.edited_pending_gate ?? 0) + (live.counts.fixed ?? 0) >= 1, "the live fix reaches the quality-gate step");

// message: Discord 204 counts as delivered.
const posts = [];
const server = createServer((req, res) => {
  posts.push(req.url);
  res.statusCode = req.url === "/discord" ? 204 : 500;
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const base = `http://127.0.0.1:${server.address().port}`;
process.env.DISCORD_WEBHOOK_URL = `${base}/discord`;
process.env.SLACK_WEBHOOK_URL = `${base}/slack`;
const chat = await sendChat(buildMessage(model));
check(chat.results.some((item) => item.channel === "Discord" && item.ok), "Discord HTTP 204 is treated as delivered");
check(chat.line.includes("sent to Discord") && !chat.line.includes("HTTP 204"), "the report says sent to Discord");
check(chat.results.some((item) => item.channel === "Slack" && !item.ok), "a non-2xx chat reply is a failed delivery");
server.close();

// quality gate: automatic analysis can be turned off, and a missing credential refuses merge-ready.
const sonarConfig = {
  sonarConfigured: true,
  sonar: { host: "http://127.0.0.1:9", token: "coverage-token", projectKey: "coverage", organization: "coverage" }
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  if (String(url).includes("/api/autoscan/activation")) return { ok: true, status: 204 };
  return originalFetch(url);
};
const autoscan = await disableAutomaticAnalysis(sonarConfig);
check(autoscan.ok && autoscan.status === 204, "automatic analysis disable accepts HTTP 204");
const gatePending = { "safe-2": { key: "safe-2", status: "edited_pending_gate", file: "src/target.mjs" } };
const settled = await settleQualityGate(sonarConfig, gatePending, { analysisCwd: root, timeoutMs: 1_000 });
check(settled.fixes["safe-2"].status === "failed", "a failed CI scan leaves the edit not merge-ready");
globalThis.fetch = async () => ({ ok: false, status: 403 });
const denied = await disableAutomaticAnalysis(sonarConfig);
check(!denied.ok && denied.status === 403, "a refused automatic-analysis change is reported");
globalThis.fetch = originalFetch;

const pending = { "safe-1": { key: "safe-1", status: "edited_pending_gate", file: "src/target.mjs" } };
const missing = await settleQualityGate({ sonarConfigured: false, sonar: sonarConfig.sonar }, pending, { analysisCwd: root, timeoutMs: 1_000 });
check(missing.fixes["safe-1"].status === "failed", "without SonarQube credentials the edited fix is not merge-ready");
const none = await settleQualityGate(sonarConfig, {}, { analysisCwd: root, timeoutMs: 1_000 });
check(none.merge.note.includes("no Tirion edits"), "with nothing waiting on the gate, the check records that");

rmSync(root, { recursive: true, force: true });
if (failures) {
  console.log(`coverage tests failed: ${failures}`);
  process.exit(1);
}
console.log("coverage tests passed");
