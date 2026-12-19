// Manager / Orchestrator. Runs a plan's tasks in dependency order, independent ones in parallel, with priorities,
// per-task timeouts, retries for retryable errors only, cancellation, and persisted state after every transition.
// It never trusts agent output: every finding is validated before its task counts as complete.
import { readJson, writeJson } from "../store.mjs";
import { AGENTS } from "./agents/index.mjs";
import { audit } from "./audit.mjs";
import { CancelledError, TaskTimeoutError } from "./errors.mjs";
import { resolveAdapter } from "./adapters.mjs";
import { draftAction } from "./approvals.mjs";
import { IMPORTANCE, makeFinding, validateFinding } from "./finding.mjs";
import { DOMAIN_CAP, allowed, assertAllowed } from "./permissions.mjs";
import { PF } from "./paths.mjs";
import { redact } from "./safety.mjs";
import * as threads from "./threads.mjs";

const TERMINAL = new Set(["completed", "failed", "skipped", "cancelled"]);
const DEAD = new Set(["failed", "skipped", "cancelled"]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const iso = () => new Date().toISOString();

export const requestCancel = (runId = "*") => writeJson(PF.cancel, { runId, at: iso() });
export const clearCancel = () => writeJson(PF.cancel, {});
const cancelRequested = (runId) => {
  const c = readJson(PF.cancel, {});
  return c.runId === "*" || c.runId === runId;
};

const save = (run) => writeJson(PF.runFile(run.id), run);
const taskList = (run) => Object.values(run.tasks);

function newRun(plan, now) {
  const tasks = Object.fromEntries(plan.tasks.map((t) => [t.id, { ...t, status: "pending", attempts: 0 }]));
  return { id: plan.runId, workflowId: plan.workflowId, objective: plan.objective, trigger: plan.trigger, notes: plan.notes ?? [], startedAt: now.toISOString(), status: "running", tasks, agents: Object.fromEntries(plan.tasks.map((t) => [t.agent, "idle"])) };
}

function skipBlocked(run) {
  for (let changed = true; changed; ) {
    changed = false;
    for (const t of taskList(run).filter((x) => x.status === "pending")) {
      const blocker = t.requires.find((id) => !run.tasks[id] || DEAD.has(run.tasks[id].status));
      if (!blocker) continue;
      Object.assign(t, { status: "skipped", error: `required task ${blocker} did not complete` });
      audit("orchestrator", "task_skipped", { runId: run.id, task: t.id, blocker });
      changed = true;
    }
  }
}

const isReady = (run, t) => t.status === "pending" && t.requires.every((id) => run.tasks[id].status === "completed") && t.after.every((id) => TERMINAL.has(run.tasks[id]?.status ?? "completed"));

function makeContext(run, t, now, signal) {
  const done = Object.fromEntries(taskList(run).filter((x) => x.status === "completed").map((x) => [x.id, { data: x.data, note: x.note }]));
  return {
    now, signal, params: t.params ?? {}, taskId: t.id, results: done, tasks: structuredClone(run.tasks), threads,
    can: (capability) => allowed(t.agent, capability),
    adapter: (domain) => {
      assertAllowed(t.agent, DOMAIN_CAP[domain]);
      return resolveAdapter(domain, now);
    },
    draft: (action) => draftAction(t.agent, action, now)
  };
}

function withLimits(promise, ms, attempt, runSignal) {
  let timer;
  let onAbort;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => {
      attempt.abort();
      reject(new TaskTimeoutError(ms));
    }, ms);
    onAbort = () => reject(new CancelledError());
    if (runSignal.aborted) onAbort();
    else runSignal.addEventListener("abort", onAbort, { once: true });
  });
  return Promise.race([promise, guard]).finally(() => {
    clearTimeout(timer);
    runSignal.removeEventListener("abort", onAbort);
  });
}

function checkOutput(output, agent) {
  if (!output || !Array.isArray(output.findings)) return [{ title: "(output)", errors: ["agent returned no findings array"] }];
  return output.findings.map((f) => ({ title: f?.title ?? "(untitled)", errors: validateFinding(f ?? {}, agent) })).filter((r) => r.errors.length);
}

function finish(run, t, status, extra = {}) {
  Object.assign(t, { status, endedAt: iso(), ...extra });
  run.agents[t.agent] = status === "completed" ? "done" : status;
  save(run);
  audit("orchestrator", `task_${status}`, { runId: run.id, task: t.id, attempts: t.attempts, error: t.error });
}

async function runTask(run, t, o, runSignal) {
  const agent = o.agents[t.agent];
  for (;;) {
    t.attempts += 1;
    Object.assign(t, { status: "running", startedAt: t.startedAt ?? iso() });
    run.agents[t.agent] = "running";
    save(run);
    audit("orchestrator", "task_started", { runId: run.id, task: t.id, attempt: t.attempts });
    const began = Date.now();
    const attempt = new AbortController();
    try {
      const output = await withLimits(agent.run(makeContext(run, t, o.now, AbortSignal.any([runSignal, attempt.signal]))), t.timeoutMs, attempt, runSignal);
      const rejected = checkOutput(output, t.agent);
      t.durationMs = Date.now() - began;
      if (rejected.length) return finish(run, t, "failed", { error: `output failed validation (${rejected.length} finding(s) rejected)`, rejected });
      const findings = output.findings.map((f) => ({ ...f, status: f.approvalId ? "awaiting_approval" : "validated" }));
      return finish(run, t, "completed", { findings, data: output.data, note: output.note, error: undefined });
    } catch (error) {
      t.durationMs = Date.now() - began;
      if (error instanceof CancelledError) return finish(run, t, "cancelled", { error: "cancelled by request" });
      t.error = redact(error.message);
      if (!error.retryable || t.attempts > t.maxRetries) return finish(run, t, "failed");
      audit("orchestrator", "task_retry", { runId: run.id, task: t.id, attempt: t.attempts, error: t.error });
      await sleep(o.backoffMs * t.attempts);
    }
  }
}

async function schedule(run, o) {
  const inflight = new Map();
  const runController = new AbortController();
  for (;;) {
    if (!runController.signal.aborted && cancelRequested(run.id)) {
      runController.abort();
      audit("orchestrator", "cancel_requested", { runId: run.id });
    }
    if (runController.signal.aborted) taskList(run).filter((t) => t.status === "pending").forEach((t) => Object.assign(t, { status: "cancelled", error: "cancelled by request" }));
    skipBlocked(run);
    const ready = taskList(run).filter((t) => isReady(run, t)).sort((a, b) => a.priority - b.priority);
    for (const t of ready.slice(0, Math.max(0, o.concurrency - inflight.size))) {
      inflight.set(t.id, runTask(run, t, o, runController.signal).finally(() => inflight.delete(t.id)));
    }
    if (!inflight.size) return;
    await Promise.race([...inflight.values(), sleep(50)]);
  }
}

const rank = (f) => IMPORTANCE.indexOf(f.importance);

/** Findings from two or more agents that share a tag are connected into one orchestrator finding. */
export function correlate(findings, ctx) {
  const byTag = {};
  for (const f of findings) for (const tag of f.tags ?? []) (byTag[tag] ??= []).push(f);
  return Object.entries(byTag)
    .filter(([, list]) => new Set(list.map((f) => f.agent)).size >= 2 && list.length >= 2)
    .map(([tag, list]) => makeFinding("orchestrator", `connected:${tag}`, {
      class: "suggestion", status: "validated", demo: list.some((f) => f.demo), source: list.some((f) => f.demo) ? "demo:orchestrator" : "orchestrator", importance: list.map((f) => f.importance).sort((a, b) => IMPORTANCE.indexOf(a) - IMPORTANCE.indexOf(b))[0],
      tags: [tag], title: `Connected findings on "${tag}" from ${[...new Set(list.map((f) => f.agent))].join(" and ")}`,
      description: `These findings share the tag "${tag}" and may be related: ${list.map((f) => f.title).join("; ")}.`,
      why: "Findings from different agents with the same tag are grouped. This links them; it does not prove a cause.",
      nextAction: "Treat them as one item when you decide what to do first.",
      evidence: list.map((f) => ({ ref: f.id, detail: f.title }))
    }, ctx));
}

function finalize(run, o) {
  for (const t of taskList(run).filter((x) => !TERMINAL.has(x.status))) Object.assign(t, { status: cancelRequested(run.id) ? "cancelled" : "skipped", error: "never became runnable" });
  const completed = taskList(run).filter((t) => t.status === "completed");
  const base = completed.flatMap((t) => t.findings);
  run.findings = [...base, ...correlate(base, { now: o.now })].sort((a, b) => rank(a) - rank(b) || String(b.timestamp).localeCompare(String(a.timestamp)));
  for (const f of run.findings.filter((x) => x.intervention)) audit("monitoring", "intervention_requested", { runId: run.id, finding: f.id, title: f.title });
  const statuses = taskList(run).map((t) => t.status);
  run.status = statuses.includes("cancelled") ? "cancelled" : statuses.every((s) => s === "completed") ? "completed" : "completed_with_failures";
  run.endedAt = iso();
  save(run);
  if (cancelRequested(run.id)) clearCancel(); // the request is spent; it must not cancel the next run
  const history = readJson(PF.history, []).filter((h) => h.runId !== run.id);
  history.push({ runId: run.id, workflowId: run.workflowId, objective: run.objective, trigger: run.trigger, startedAt: run.startedAt, endedAt: run.endedAt, status: run.status, tasks: Object.fromEntries(taskList(run).map((t) => [t.id, t.status])), findings: run.findings.length });
  writeJson(PF.history, history);
  audit("orchestrator", "run_finished", { runId: run.id, status: run.status });
  return run;
}

/** Runs a plan. A finished run with the same id is returned as is (no duplicate execution); an unfinished one resumes. */
export async function execute(plan, options = {}) {
  const o = { agents: AGENTS, concurrency: 4, backoffMs: 200, now: new Date(), ...options };
  let run = readJson(PF.runFile(plan.runId));
  if (run && run.status !== "running") {
    audit("orchestrator", "duplicate_run_refused", { runId: plan.runId, status: run.status });
    return { ...run, duplicate: true };
  }
  if (run) for (const t of taskList(run).filter((x) => x.status === "running")) t.status = "pending"; // cut off mid-call: run again
  run ??= newRun(plan, o.now);
  save(run);
  audit("orchestrator", run.startedAt === o.now.toISOString() ? "run_started" : "run_resumed", { runId: run.id, tasks: Object.keys(run.tasks) });
  await schedule(run, o);
  return finalize(run, o);
}
