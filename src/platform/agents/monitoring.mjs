// System Monitoring agent: API error rates and slow endpoints from the system adapter, plus the health of this run's own
// agent tasks (failed, retried, slow). It runs after the other agents so it can see how they went, and it flags
// `intervention` when a person should look, which the orchestrator records and ranks.
import { localResources } from "../adapters.mjs";
import { makeFinding } from "../finding.mjs";

const ERROR_RATE_LIMIT = 0.02;
const SLOW_P95_MS = 1500;
const pct = (n) => `${(n * 100).toFixed(1)}%`;

function endpointFindings(endpoints) {
  return endpoints.flatMap((e) => {
    const rate = e.errors / e.calls;
    const out = [];
    if (rate > ERROR_RATE_LIMIT) out.push({ key: `errors:${e.path}`, importance: "high", intervention: true, tags: ["export", "api"], title: `${e.path} failing ${pct(rate)} of calls`, description: `${e.errors} of ${e.calls} calls failed in the sample window, above the ${pct(ERROR_RATE_LIMIT)} limit.`, why: "Error rate = failed calls divided by all calls.", nextAction: "Check the error logs for this endpoint and recent deploys.", evidence: [{ ref: `endpoint:${e.path}`, detail: `${e.errors}/${e.calls} errors` }] });
    if (e.p95Ms > SLOW_P95_MS) out.push({ key: `slow:${e.path}`, importance: "medium", tags: ["performance", "api"], title: `${e.path} is slow: p95 ${e.p95Ms} ms`, description: `The 95th percentile latency is above ${SLOW_P95_MS} ms.`, why: "p95 latency compared with a fixed limit.", nextAction: "Profile the endpoint; check the database queries it runs.", evidence: [{ ref: `endpoint:${e.path}`, detail: `p95 ${e.p95Ms} ms` }] });
    return out;
  });
}

function taskFindings(tasks, slowMs) {
  return Object.values(tasks).filter((t) => t.agent !== "monitoring").flatMap((t) => {
    if (t.status === "failed") return [{ key: `task-failed:${t.id}`, importance: "high", intervention: true, tags: ["agent-health"], title: `The ${t.agent} agent failed`, description: `After ${t.attempts} attempt(s): ${t.error}.`, why: "Task status read from the orchestrator's persisted run state.", nextAction: "Fix the cause and run the workflow again; its findings are missing from this report.", evidence: [{ ref: `task:${t.id}`, detail: `${t.status}: ${t.error}` }] }];
    if (t.status === "skipped") return [{ key: `task-skipped:${t.id}`, importance: "medium", tags: ["agent-health"], title: `The ${t.agent} agent did not run`, description: `${t.error}.`, why: "A task whose required dependency failed is skipped, not guessed.", nextAction: "Resolve the failed dependency first.", evidence: [{ ref: `task:${t.id}`, detail: t.error ?? "skipped" }] }];
    if (t.attempts > 1) return [{ key: `task-retried:${t.id}`, importance: "low", tags: ["agent-health"], title: `The ${t.agent} agent needed ${t.attempts} attempts`, description: "It recovered after a retryable error.", why: "Attempts above one are recorded.", nextAction: "No action needed unless it keeps happening.", evidence: [{ ref: `task:${t.id}`, detail: `${t.attempts} attempts` }] }];
    if (t.durationMs > slowMs) return [{ key: `task-slow:${t.id}`, importance: "low", tags: ["agent-health", "performance"], title: `The ${t.agent} agent took ${Math.round(t.durationMs / 1000)}s`, description: `That is above the ${Math.round(slowMs / 1000)}s limit.`, why: "Task duration measured by the orchestrator.", nextAction: "Check the data source it reads.", evidence: [{ ref: `task:${t.id}`, detail: `${t.durationMs} ms` }] }];
    return [];
  });
}

export const monitoring = {
  name: "monitoring",
  async run(ctx) {
    const system = ctx.adapter("system");
    const endpoints = await system.endpoints();
    const rules = [...endpointFindings(endpoints), ...taskFindings(ctx.tasks, ctx.params.slowTaskMs ?? 5000)];
    const findings = rules.map(({ key, ...fields }) => makeFinding("monitoring", key, { source: system.label, demo: system.demo, ...fields }, ctx));
    return { findings, data: { endpoints, resources: localResources() }, note: `${endpoints.length} endpoints and ${Object.keys(ctx.tasks).length} agent tasks checked` };
  }
};
