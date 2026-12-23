// The pull-the-plug test. Starts a shift in a scratch folder, kills it between fixes, starts it again,
// and checks that the second start continued instead of redoing finished work.
//   node scripts/pull-the-plug.mjs          SIGTERM (a polite kill)
//   node scripts/pull-the-plug.mjs --hard   SIGKILL (power cut: no handler runs)
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const signal = process.argv.includes("--hard") ? "SIGKILL" : "SIGTERM";
const entry = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "index.mjs");
const root = mkdtempSync(join(tmpdir(), "nightshift-plug-"));
const env = { ...process.env, NIGHTSHIFT_ROOT: root, NIGHTSHIFT_STEP_DELAY_MS: "1500", NIGHTSHIFT_LIVE: "0" };
for (const name of ["SONAR_TOKEN", "SONAR_ORGANIZATION", "SONAR_PROJECT_KEY", "SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "RESEND_API_KEY"]) delete env[name]; // keep the test local and deterministic
const json = (file) => JSON.parse(readFileSync(join(root, "state", file), "utf8"));
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) process.exitCode = 1;
};
const run = () => spawn(process.execPath, [entry], { env, stdio: ["ignore", "pipe", "pipe"] });
const exited = (child) => new Promise((resolve) => child.once("exit", (code, sig) => resolve({ code, sig })));

console.log(`scratch shift in ${root}; kill signal ${signal}`);
const first = run();
const firstExit = exited(first);
for (const started = Date.now(); ; ) {
  const fixes = existsSync(join(root, "state", "fixes.json")) ? json("fixes.json") : {};
  if (Object.keys(fixes).length >= 1) break; // one fix is saved; the shift is sleeping before the next
  if (Date.now() - started > 30_000) throw new Error("the shift never saved a fix");
  await new Promise((r) => setTimeout(r, 50));
}
first.kill(signal);
const killed = await firstExit;
const before = json("fixes.json");
const scannedAt = json("issues.json").scannedAt;
check(killed.code === 143 || killed.sig === signal, `first run stopped by ${signal} (exit ${killed.code ?? killed.sig})`);
check(json("shift.json").status === "running", "shift is marked running, not finished");
check(Object.keys(before).length < 3, `killed mid-way: ${Object.keys(before).length} of 3 fixes saved`);

const second = run();
let output = "";
second.stdout.on("data", (c) => { output += c; });
const secondExit = await exited(second);
check(secondExit.code === 0, `second start finished (exit ${secondExit.code})`);
check(/RESUMING/.test(output), "second start said RESUMING");
check(!/step scan started/.test(output), "scanner was not run again");
check(json("issues.json").scannedAt === scannedAt, "issues.json is the one from the first run");
const after = json("fixes.json");
check(Object.keys(after).length === 3, "all 3 picked issues are handled");
const key = Object.keys(before)[0];
check(after[key].startedAt === before[key].startedAt, `finished fix ${key} was not redone`);
check(json("shift.json").status === "finished", "shift is marked finished");
check(existsSync(join(root, "state", "omega-memory.json")), "Omega memory saved the shift");
check(existsSync(join(root, "reports", "morning-report.md")), "morning report written");
check(/resumed/.test(readFileSync(join(root, "reports", "morning-report.md"), "utf8")), "report mentions the resume");
console.log(process.exitCode ? "pull-the-plug test FAILED" : "pull-the-plug test passed");
