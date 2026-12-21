// One night shift: Scanner -> Planner -> Reporter. After a crash the supervisor starts this again and it
// continues from Omega memory / the last saved step.
import { dirname } from "node:path";
import { FILES, loadConfig } from "./config.mjs";
import { clearProgress, loadProgress, observe, saveProgress, syncProgress } from "./memory.mjs";
import { killActiveChild } from "./planner.mjs";
import { ensureDirs, log, openLog, readJson, remove } from "./store.mjs";
import { createRunner, nightShiftWorkflow } from "./workflow.mjs";

const stateDir = () => `${dirname(FILES.shift)}/`;

ensureDirs();
const config = loadConfig();
const now = () => new Date().toISOString();

await syncProgress();
let shift = await loadProgress(FILES.shift);
if (!shift || shift.status !== "running") {
  // No unfinished shift: start a new night with clean state.
  for (const file of [FILES.checkpoint, FILES.issues, FILES.plan, FILES.fixes, FILES.mergeReady]) remove(file);
  await clearProgress();
  shift = { runId: now().replace(/[:.]/g, "-"), status: "running", live: config.live, startedAt: now(), starts: [], signals: [], completedSteps: [] };
}
const saved = await loadProgress(FILES.checkpoint);
const resuming = Boolean(saved?.checkpoint);
shift.starts.push({ at: now(), pid: process.pid, mode: resuming ? "resume" : shift.starts.length ? "restart" : "fresh", live: config.live, nextSteps: saved?.checkpoint?.nextNodeIds });
await saveProgress(FILES.shift, shift);
const logFile = openLog(shift.runId);
log("shift", resuming
  ? `RESUMING shift ${shift.runId} from checkpoint (done: ${saved.checkpoint.completedNodeIds.join(", ")}; next: ${saved.checkpoint.nextNodeIds.join(", ")})`
  : `starting shift ${shift.runId} (${config.live ? "live" : "dry run"})`);
log("shift", `state: ${stateDir()} log: ${logFile}`);
observe(resuming ? "resumed shift" : "started shift", { runId: shift.runId, live: config.live });

let currentStep;
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    log("shift", `${signal} received during step ${currentStep ?? "(between steps)"}; progress is saved, the supervisor will continue`);
    killActiveChild();
    const current = readJson(FILES.shift, shift);
    current.signals = [...(current.signals ?? []), { at: now(), signal, step: currentStep }];
    const code = signal === "SIGINT" ? 130 : 143;
    void saveProgress(FILES.shift, current)
      .catch((error) => log("shift", `could not save progress after ${signal}: ${error.message}`))
      .finally(() => process.exit(code));
  });
}

const workflow = nightShiftWorkflow();
const runner = createRunner(config, { onStep: (step) => { currentStep = step; } });
const input = { shiftId: shift.runId };
const result = resuming
  ? await runner.resume(workflow, { input }, { checkpoint: saved.checkpoint })
  : await runner.run(workflow, { input });

const finished = await loadProgress(FILES.shift, shift);
finished.status = result.status === "succeeded" ? "finished" : "running"; // a failed run stays resumable
finished.endedAt = now();
finished.lastStatus = result.status;
await saveProgress(FILES.shift, finished);
observe(`workflow ${result.status}`, { runId: shift.runId, status: result.status });
log("shift", `workflow ${result.status}`);
if (result.status !== "succeeded") {
  console.error(`shift did not finish (${result.status}); restarting from the last saved step`);
  process.exit(1);
}
console.log(`\nreport: ${FILES.report}\ndashboard: ${FILES.dashboard}\nstate:  ${stateDir()}\nlog:    ${logFile}`);
