// Turns a workflow into an execution plan: one task per agent, with dependencies, priorities, timeouts and retries.
const DEFAULTS = { priority: 5, timeoutMs: 30_000, maxRetries: 2 };
const PRIORITY = { finance: 1, engineering: 1, research: 2, customer: 2, subscriptions: 3, monitoring: 9 };

export const dateKey = (now) => now.toISOString().slice(0, 10);

export function buildPlan(workflow, now = new Date(), { runId, trigger = "manual", overrides = {} } = {}) {
  const agents = new Set(workflow.agents);
  const notes = [];
  if (agents.has("subscriptions") && !agents.has("finance")) {
    agents.add("finance");
    notes.push("finance was added because the subscriptions agent needs its recurring-charge data");
  }
  if (!agents.has("monitoring")) {
    agents.add("monitoring");
    notes.push("system monitoring is always included so failed or slow agent tasks are reported");
  }
  const work = [...agents].filter((a) => a !== "monitoring");
  const tasks = [...agents].map((agent) => ({
    id: agent, agent, priority: PRIORITY[agent] ?? DEFAULTS.priority, timeoutMs: DEFAULTS.timeoutMs, maxRetries: DEFAULTS.maxRetries,
    requires: agent === "subscriptions" ? ["finance"] : [],
    after: agent === "monitoring" ? work : [],
    params: workflow.params ?? {},
    ...overrides[agent]
  }));
  return { runId: runId ?? `${workflow.id}-${dateKey(now)}`, workflowId: workflow.id, objective: workflow.objective, trigger, notes, tasks };
}
