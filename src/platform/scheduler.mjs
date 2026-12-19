// Scheduling and event triggers. `tick` is meant to be called often (cron, or the overnight loop); it starts a workflow
// at most once per window because the window key is saved before the run starts. Events dedupe on name + payload.
import { createHash } from "node:crypto";
import { audit } from "./audit.mjs";
import { execute } from "./orchestrator.mjs";
import { buildPlan } from "./plan.mjs";
import { writeIntelReport } from "./intel-report.mjs";
import { loadWorkflows, saveWorkflow } from "./workflows.mjs";

const pad = (n) => String(n).padStart(2, "0");
const localKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Returns { due, key }. A nightly workflow is due inside its window, once per window. */
export function isDue(wf, now) {
  if (wf.status !== "active") return { due: false };
  if (wf.schedule.kind === "once") return { due: !wf.lastRunKey, key: "once" };
  if (wf.schedule.kind !== "nightly") return { due: false };
  const [h, m] = wf.schedule.at.split(":").map(Number);
  const start = new Date(now);
  start.setHours(h, m, 0, 0);
  if (start > now) start.setDate(start.getDate() - 1);
  const key = localKey(start);
  return { due: now - start < (wf.schedule.forMs ?? 21_600_000) && wf.lastRunKey !== key, key };
}

export async function runWorkflow(wf, now = new Date(), { runId, trigger = "manual", force = false, exec } = {}) {
  const id = runId ?? (force ? `${wf.id}-${now.toISOString().slice(0, 10)}-${now.getTime().toString(36)}` : undefined);
  const run = await execute(buildPlan(wf, now, { runId: id, trigger }), { now, ...exec });
  const report = run.duplicate ? undefined : await writeIntelReport(run);
  return { run, report };
}

export async function tick(now = new Date(), options = {}) {
  const ran = [];
  for (const wf of Object.values(loadWorkflows())) {
    const { due, key } = isDue(wf, now);
    if (!due) continue;
    saveWorkflow({ ...wf, lastRunKey: key, lastRunAt: now.toISOString() }); // saved first: a second tick cannot start it again
    audit("scheduler", "workflow_due", { id: wf.id, key });
    ran.push(await runWorkflow(wf, now, { runId: `${wf.id}-${key}`, trigger: "schedule", ...options }));
  }
  return ran;
}

export async function emitEvent(name, payload = {}, now = new Date(), options = {}) {
  const hash = createHash("sha256").update(`${name}:${JSON.stringify(payload)}`).digest("hex").slice(0, 8);
  const matches = Object.values(loadWorkflows()).filter((wf) => wf.status === "active" && wf.schedule.kind === "event" && wf.schedule.on === name);
  audit("scheduler", "event", { name, matches: matches.map((w) => w.id) });
  const ran = [];
  for (const wf of matches) ran.push(await runWorkflow(wf, now, { runId: `${wf.id}-event-${hash}`, trigger: `event:${name}`, ...options }));
  return ran;
}
