// Crash-restart test. Starts the supervisor, kills the shift process, and checks that the supervisor
// starts it again from Omega memory without a second manual start. Also checks that deleting the JSON
// snapshot still resumes from Omega memory.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const watch = join(rootDir, "src", "watch.mjs");
const index = join(rootDir, "src", "index.mjs");
const root = mkdtempSync(join(tmpdir(), "nightshift-crash-"));
const env = { ...process.env, NIGHTSHIFT_ROOT: root, NIGHTSHIFT_STEP_DELAY_MS: "1500", NIGHTSHIFT_LIVE: "0", NIGHTSHIFT_MAX_RESTARTS: "5" };
for (const name of ["SONAR_TOKEN", "SONAR_ORGANIZATION", "SONAR_PROJECT_KEY", "SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "RESEND_API_KEY"]) delete env[name];
const json = (base, file) => JSON.parse(readFileSync(join(base, "state", file), "utf8"));
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) process.exitCode = 1;
};
const waitForFix = async (base) => {
  for (const started = Date.now(); ; ) {
    const fixes = existsSync(join(base, "state", "fixes.json")) ? json(base, "fixes.json") : {};
    if (Object.keys(fixes).length >= 1) return;
    if (Date.now() - started > 30_000) throw new Error("the shift never saved a fix");
    await new Promise((r) => setTimeout(r, 50));
  }
};
console.log(`scratch supervisor in ${root}`);
const supervisor = spawn(process.execPath, [watch], { env, stdio: ["ignore", "pipe", "pipe"] });
let output = "";
supervisor.stdout.on("data", (chunk) => { output += chunk; });
supervisor.stderr.on("data", (chunk) => { output += chunk; });
const supervisorExit = new Promise((resolve) => supervisor.once("exit", (code, sig) => resolve({ code, sig })));
await waitForFix(root);
const before = json(root, "fixes.json");
const scannedAt = json(root, "issues.json").scannedAt;
check(existsSync(join(root, "state", "omega-memory.json")), "Omega memory file was written");
check(existsSync(join(root, "state", "omega-events.jsonl")), "Omega memory event log was written");
const childPid = json(root, "watch.json").childPid;
check(Number.isInteger(childPid) && childPid > 0, "supervisor recorded the shift child pid");
process.kill(childPid, "SIGKILL");

const finished = await Promise.race([
  supervisorExit,
  new Promise((_, reject) => setTimeout(() => reject(new Error("supervisor did not finish after the crash")), 45_000))
]);
check(finished.code === 0, `supervisor finished after the crash (exit ${finished.code})`);
check(/restart \d+ of/.test(output), "supervisor logged a restart");
check(/RESUMING/.test(output), "restarted shift said RESUMING");
check(json(root, "issues.json").scannedAt === scannedAt, "scanner was not rerun after the crash");
const after = json(root, "fixes.json");
check(Object.keys(after).length === 3, "all 3 picked issues are handled");
const key = Object.keys(before)[0];
check(after[key].startedAt === before[key].startedAt, `finished fix ${key} was not redone`);
check(json(root, "shift.json").status === "finished", "shift is marked finished");

const memoryRoot = mkdtempSync(join(tmpdir(), "nightshift-memory-"));
const memoryEnv = { ...env, NIGHTSHIFT_ROOT: memoryRoot, NIGHTSHIFT_STEP_DELAY_MS: "1500" };
const first = spawn(process.execPath, [index], { env: memoryEnv, stdio: ["ignore", "pipe", "pipe"] });
const firstExit = new Promise((resolve) => first.once("exit", (code) => resolve(code)));
await waitForFix(memoryRoot);
first.kill("SIGKILL");
await firstExit;
const savedFixes = json(memoryRoot, "fixes.json");
const savedScan = json(memoryRoot, "issues.json").scannedAt;
for (const file of ["shift.json", "checkpoint.json", "issues.json", "plan.json", "fixes.json"]) {
  rmSync(join(memoryRoot, "state", file), { force: true });
}
const second = spawn(process.execPath, [index], { env: { ...memoryEnv, NIGHTSHIFT_STEP_DELAY_MS: "0" }, stdio: ["ignore", "pipe", "pipe"] });
let resumeOut = "";
second.stdout.on("data", (chunk) => { resumeOut += chunk; });
const secondCode = await new Promise((resolve) => second.once("exit", resolve));
check(secondCode === 0, `resume from Omega memory finished (exit ${secondCode})`);
check(/RESUMING/.test(resumeOut), "missing JSON snapshot resumed from Omega memory");
check(!/step scan started/.test(resumeOut), "memory resume did not rerun the scanner");
check(json(memoryRoot, "issues.json").scannedAt === savedScan, "issues restored from Omega memory");
const restored = json(memoryRoot, "fixes.json");
const savedKey = Object.keys(savedFixes)[0];
check(restored[savedKey].startedAt === savedFixes[savedKey].startedAt, "finished fix restored from Omega memory was not redone");

console.log(process.exitCode ? "crash-restart test FAILED" : "crash-restart test passed");
