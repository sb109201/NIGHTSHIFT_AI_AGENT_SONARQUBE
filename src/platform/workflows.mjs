// Conversational workflow builder. A plain sentence becomes a structured workflow: which agents, which schedule or event,
// which permissions and facts are missing. The parser is rule-based (keywords), not a language model, so it only
// understands what its rules cover and asks when it cannot tell. A workflow stays a draft until an owner activates it.
import { createHash } from "node:crypto";
import { githubBase } from "../digest.mjs";
import { readJson, writeJson } from "../store.mjs";
import { audit } from "./audit.mjs";
import { AGENT_DOMAINS, DOMAIN_CAP, domainGranted, requireRole } from "./permissions.mjs";
import { PF } from "./paths.mjs";

const AGENT_RULES = [
  ["subscriptions", /subscription|recurring charge|free trial|cancel/i],
  ["finance", /financ|spend|transaction|\bbills?\b|budget|savings|\bcash\b|money|expens/i],
  ["research", /portfolio|invest|stock|\betfs?\b|market|research|holdings|news/i],
  ["engineering", /github|\brepo\b|repository|pull request|\bprs?\b|\bbugs?\b|\bci\b|critical issue|fixes\b|\bfix\b/i],
  ["customer", /customer|support|complaint|ticket|feedback/i],
  ["monitoring", /\b(api|backend|system|workflow|agent) (health|failures?|errors?)|uptime|incident|slow (operations?|endpoints?)/i]
];
const NOT_TICKERS = new Set(["ETF", "ETFS", "PR", "PRS", "CI", "API", "AI", "AM", "PM", "MCP", "USD", "CSV", "SQL", "I"]);
const CHANNELS = [["slack", /slack/i, "SLACK_WEBHOOK_URL"], ["email", /e-?mail|gmail|inbox/i, "RESEND_API_KEY"]];

export const loadWorkflows = () => readJson(PF.workflows, {});
export const getWorkflow = (id) => {
  const found = loadWorkflows()[id];
  if (!found) throw new Error(`no workflow ${id}`);
  return found;
};
export const saveWorkflow = (wf) => writeJson(PF.workflows, { ...loadWorkflows(), [wf.id]: wf });

function detectSchedule(text, warnings) {
  if (/\bevery (night|evening)\b|\bnightly\b|\beach night\b/i.test(text)) return { kind: "nightly", at: "02:00", forMs: 21_600_000 };
  if (/\bwhen\b/i.test(text) && /\b(ci|build|pipeline)\b/i.test(text) && /fail/i.test(text)) return { kind: "event", on: "ci_failed" };
  if (/\bwhen\b/i.test(text) && /new (critical )?(issue|ticket|bug)/i.test(text)) return { kind: "event", on: "issue_opened" };
  if (/\bevery (mon|tues|wednes|thurs|fri|satur|sun)day\b|\bweekly\b/i.test(text)) warnings.push("weekly schedules are not supported yet; this will run once when activated");
  return { kind: "once" };
}

function detectDelivery(text, assumptions) {
  const channels = ["file", ...CHANNELS.filter(([, re]) => re.test(text)).map(([name]) => name)];
  const by = /\bby (\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (by) {
    const hour = (Number(by[1]) % 12) + (by[3].toLowerCase() === "pm" ? 12 : 0);
    return { by: `${String(hour).padStart(2, "0")}:${by[2] ?? "00"}`, channels };
  }
  if (/morning/i.test(text)) assumptions.push("'morning' is read as 07:00");
  return { by: /morning/i.test(text) ? "07:00" : undefined, channels };
}

function detectRepo(text) {
  const named = /\b([A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+)\b/.exec(text.replace(/\band\/or\b/gi, ""));
  const remote = githubBase()?.replace("https://github.com/", "");
  return named?.[1] ?? process.env.GITHUB_REPO ?? remote;
}

function domainsFor(agents, params) {
  const domains = new Set(["system"]); // monitoring is always part of a run
  for (const a of agents) for (const d of AGENT_DOMAINS[a] ?? []) domains.add(d);
  if (agents.includes("research") && params.tickers?.length && !agents.includes("finance") && !agents.includes("subscriptions")) domains.delete("finance");
  return [...domains];
}

/** Recomputes what is still missing. Called on build, on every update and again at activation. */
export function refresh(wf) {
  const questions = [];
  if (!wf.agents.length) questions.push({ id: "agents", question: "Which jobs should NightShift do? (finances, subscriptions, investments, GitHub, customers, system health)" });
  if (wf.agents.includes("research") && !wf.params.tickers?.length && !domainGranted("finance")) questions.push({ id: "tickers", question: "Which tickers or ETFs should be tracked? (or grant finance read access so holdings are used)" });
  if (wf.agents.includes("engineering") && !wf.params.repo) questions.push({ id: "repo", question: "Which GitHub repository (owner/name)?" });
  const missing = domainsFor(wf.agents, wf.params).filter((d) => !domainGranted(d)).map((d) => ({ domain: d, capability: DOMAIN_CAP[d], command: `npm run platform -- grant ${d}` }));
  const warnings = (wf.warnings ?? []).filter((w) => !w.startsWith("channel "));
  for (const [name, , env] of CHANNELS) if (wf.delivery.channels.includes(name) && !process.env[env]) warnings.push(`channel ${name} is requested but not configured (${env}); the report is still written to disk`);
  const blocked = questions.length || missing.length;
  return { ...wf, questions, permissions: { required: domainsFor(wf.agents, wf.params), missing }, warnings, status: wf.status === "active" && !blocked ? "active" : blocked ? "needs_input" : "draft" };
}

export function parseInstruction(text) {
  const assumptions = [];
  const warnings = [];
  const agents = AGENT_RULES.filter(([, re]) => re.test(text)).map(([a]) => a);
  const all = /\beverything\b/i.test(text) ? Object.keys(AGENT_DOMAINS) : agents;
  const params = {};
  if (all.includes("research")) params.tickers = [...new Set((text.match(/\b[A-Z]{2,5}\b/g) ?? []).filter((t) => !NOT_TICKERS.has(t)))];
  if (all.includes("engineering")) params.repo = detectRepo(text);
  const schedule = detectSchedule(text, warnings);
  if (schedule.kind === "once") assumptions.push("no repeating schedule was given: it runs once, when activated and ticked");
  if (schedule.kind === "nightly") assumptions.push("'every night' is read as a 02:00 start with a six-hour window");
  const delivery = detectDelivery(text, assumptions);
  if (delivery.by) assumptions.push("the report is written when the run finishes; it is not held back until the delivery time");
  return { id: `wf-${createHash("sha256").update(text.trim().toLowerCase()).digest("hex").slice(0, 8)}`, objective: text.trim(), createdAt: new Date().toISOString(), agents: all, params, schedule, delivery, assumptions, warnings, status: "draft" };
}

export function createWorkflow(text, actor) {
  requireRole(actor, "draft");
  const existing = loadWorkflows()[parseInstruction(text).id];
  if (existing) return refresh(existing);
  const wf = refresh(parseInstruction(text));
  saveWorkflow(wf);
  audit(actor.name, "workflow_drafted", { id: wf.id, agents: wf.agents, status: wf.status });
  return wf;
}

export function updateWorkflow(id, patch, actor) {
  requireRole(actor, "draft");
  const wf = getWorkflow(id);
  const next = refresh({ ...wf, params: { ...wf.params, ...patch } });
  saveWorkflow(next);
  audit(actor.name, "workflow_updated", { id, keys: Object.keys(patch) });
  return next;
}

export function activate(id, actor) {
  requireRole(actor, "configure");
  const wf = refresh({ ...getWorkflow(id), status: "draft" });
  if (wf.status === "needs_input") {
    saveWorkflow(wf);
    throw new Error(`workflow ${id} cannot be activated yet: ${[...wf.questions.map((q) => q.question), ...wf.permissions.missing.map((m) => `grant ${m.domain} (${m.command})`)].join("; ")}`);
  }
  const active = { ...wf, status: "active", activatedBy: actor.name, activatedAt: new Date().toISOString() };
  saveWorkflow(active);
  audit(actor.name, "workflow_activated", { id, schedule: active.schedule });
  return active;
}

export function describeWorkflow(wf) {
  return [
    `Workflow ${wf.id} [${wf.status}]`, `  objective: ${wf.objective}`, `  agents: ${wf.agents.join(", ") || "none understood"} ${wf.agents.includes("monitoring") ? "" : " (+ monitoring, always)"}`,
    `  schedule: ${JSON.stringify(wf.schedule)}`, `  deliver: ${wf.delivery.channels.join(", ")}${wf.delivery.by ? ` by ${wf.delivery.by}` : ""}`,
    ...wf.questions.map((q) => `  QUESTION: ${q.question}`), ...wf.permissions.missing.map((m) => `  NEEDS PERMISSION: ${m.capability}  ->  ${m.command}`),
    ...wf.warnings.map((w) => `  WARNING: ${w}`), ...wf.assumptions.map((a) => `  assumption: ${a}`)
  ].join("\n");
}
