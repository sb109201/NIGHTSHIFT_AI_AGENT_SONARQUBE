// Stays on duty for NIGHTSHIFT_FOR_MS (default 6 hours). Can run any time of day.
// Runs one shift if none has finished (or resumes a shift left "running"), then checks in on an interval.
// Omega checkpoints mean a killed or restarted process continues; this script does not keep a sleeping Mac awake.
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
const live = process.env.NIGHTSHIFT_LIVE === "1" ? "1" : "0";

mkdirSync(runsDir, { recursive: true });

const line = (message) => {
  const text = `${new Date().toISOString()} ${message}`;
  appendFileSync(logPath, `${text}\n`);
  console.log(text);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function runShift() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry], {
      env: { ...process.env, NIGHTSHIFT_LIVE: live, NIGHTSHIFT_ROOT: root },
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
    line(`${signal} received; leaving state/ as it is (Omega checkpoint is on disk; run again to resume)`);
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

line(`duty window started for ${forMs}ms, check every ${intervalMs}ms, live=${live}`);
line(`log: ${logPath}`);
const deadline = Date.now() + forMs;
const dutyStartedAt = Date.now();

function readShift() {
  if (!existsSync(shiftPath)) return null;
  try {
    return JSON.parse(readFileSync(shiftPath, "utf8"));
  } catch {
    return null;
  }
}

// A finished shift from an earlier duty window must not block tonight's run.
// The hosted job checks out the last committed state, which is usually already finished.
function finishedBeforeThisDuty(shift) {
  if (!shift || shift.status !== "finished") return false;
  const ended = Date.parse(shift.endedAt ?? "");
  return !Number.isFinite(ended) || ended < dutyStartedAt;
}

while (!stopping && Date.now() < deadline) {
  const shift = readShift();
  const status = shift?.status ?? null;
  if (status === "finished" && !finishedBeforeThisDuty(shift)) {
    line(`still on duty; shift finished; report ${reportPath}`);
  } else {
    line(status === "running" ? "resuming unfinished shift from Omega checkpoint" : "starting shift");
    const code = await runShift();
    line(`shift exited ${code}`);
  }
  const wait = Math.min(intervalMs, deadline - Date.now());
  if (wait <= 0 || stopping) break;
  await sleep(wait);
}

if (!stopping) line("duty window ended");
