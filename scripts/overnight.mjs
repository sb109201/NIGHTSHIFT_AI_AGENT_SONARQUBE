// Stays on duty for NIGHTSHIFT_FOR_MS (default 6 hours).
// Runs one dry shift if none has finished, then checks in on an interval.
// A finished shift is not started again and state/ is not deleted.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const codeRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = process.env.NIGHTSHIFT_ROOT ?? codeRoot;
const runsDir = join(root, "runs");
const logPath = join(runsDir, "overnight.log");
const shiftPath = join(root, "state", "shift.json");
const reportPath = join(root, "reports", "morning-report.md");
const entry = join(codeRoot, "src", "index.mjs");
const forMs = Number(process.env.NIGHTSHIFT_FOR_MS) || 21_600_000;
const intervalMs = Number(process.env.NIGHTSHIFT_INTERVAL_MS) || 600_000;

mkdirSync(runsDir, { recursive: true });

const line = (message) => {
  const text = `${new Date().toISOString()} ${message}`;
  appendFileSync(logPath, `${text}\n`);
  console.log(text);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function shiftStatus() {
  if (!existsSync(shiftPath)) return null;
  try {
    return JSON.parse(readFileSync(shiftPath, "utf8")).status ?? null;
  } catch {
    return null;
  }
}

function runShift() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry], {
      env: { ...process.env, NIGHTSHIFT_LIVE: "0", NIGHTSHIFT_ROOT: root },
      stdio: "inherit"
    });
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    line(`${signal} received; leaving state/ as it is`);
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

line(`overnight started for ${forMs}ms, check every ${intervalMs}ms`);
line(`log: ${logPath}`);
const deadline = Date.now() + forMs;

while (!stopping && Date.now() < deadline) {
  const status = shiftStatus();
  if (status === "finished") {
    line(`still on duty; no new issues; report ${reportPath}`);
  } else {
    line(status === "running" ? "resuming unfinished shift" : "starting first shift");
    const code = await runShift();
    line(`shift exited ${code}`);
  }
  const wait = Math.min(intervalMs, deadline - Date.now());
  if (wait <= 0 || stopping) break;
  await sleep(wait);
}

if (!stopping) line("overnight window ended");
