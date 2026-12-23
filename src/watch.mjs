// Supervisor for one night shift. If the shift process dies while the shift is still running, this
// starts it again from Omega memory. Ctrl-C / SIGTERM stops the supervisor and does not restart.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FILES, loadConfig } from "./config.mjs";
import { observe, syncProgress } from "./memory.mjs";
import { ensureDirs, log, openLog, readJson, writeJson } from "./store.mjs";

const entry = join(dirname(fileURLToPath(import.meta.url)), "index.mjs");
const maxRestarts = Number.parseInt(process.env.NIGHTSHIFT_MAX_RESTARTS ?? "", 10);
const restartLimit = Number.isFinite(maxRestarts) && maxRestarts >= 0 ? maxRestarts : 20;

ensureDirs();
loadConfig();

let child;
let stopping = false;
let restarts = 0;

function runShift() {
  return new Promise((resolve) => {
    child = spawn(process.execPath, [entry], { env: process.env, stdio: "inherit" });
    writeJson(FILES.watch, { supervisorPid: process.pid, childPid: child.pid, at: new Date().toISOString() });
    child.once("exit", (code, signal) => {
      child = undefined;
      resolve({ code: code ?? 1, signal });
    });
  });
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    child?.kill(signal);
  });
}

await syncProgress();
openLog(readJson(FILES.shift, {}).runId ?? "watch");
log("watch", "supervisor started; a crash restarts the shift from Omega memory");

while (!stopping) {
  await syncProgress();
  const result = await runShift();
  if (stopping) break;
  await syncProgress();
  const after = readJson(FILES.shift, {});
  if (after.status === "finished" && result.code === 0) break;
  restarts += 1;
  observe("shift process died; restarting", { code: result.code, signal: result.signal, restarts });
  log("watch", `shift process exited ${result.signal ?? result.code} while still running; restart ${restarts} of ${restartLimit}`);
  if (restarts > restartLimit) {
    console.error("shift crashed too many times; leaving Omega memory in place for the next start");
    process.exit(1);
  }
}

if (stopping) process.exit(130);
