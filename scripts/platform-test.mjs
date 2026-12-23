// Platform tests: each agent alone, parallel runs, retries and failures, validation, approvals, scheduling, cancellation,
// permissions, reports and the optional GitHub adapter. Runs in a scratch folder with every webhook and key removed.
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "nightshift-platform-"));
process.env.NIGHTSHIFT_ROOT = root;
for (const name of ["SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "RESEND_API_KEY", "GITHUB_TOKEN", "GITHUB_REPO", "GITHUB_API_URL", "SONAR_TOKEN"]) delete process.env[name];
process.env.GITHUB_REPO = "owner/repo"; // a repo name alone keeps the GitHub adapter on demo data (no token)

const { PF } = await import("../src/platform/paths.mjs");
const { execute, requestCancel } = await import("../src/platform/orchestrator.mjs");
const { buildPlan } = await import("../src/platform/plan.mjs");
const { AGENTS } = await import("../src/platform/agents/index.mjs");
const { DOMAINS, setGrant } = await import("../src/platform/permissions.mjs");
const approvals = await import("../src/platform/approvals.mjs");
const { TransientError } = await import("../src/platform/errors.mjs");
const { makeFinding } = await import("../src/platform/finding.mjs");
const { readAudit } = await import("../src/platform/audit.mjs");
const wfs = await import("../src/platform/workflows.mjs");
const sched = await import("../src/platform/scheduler.mjs");
const { writeIntelReport } = await import("../src/platform/intel-report.mjs");
const { answer } = await import("../src/platform/ask.mjs");
const { listThreads } = await import("../src/platform/threads.mjs");

const owner = { name: "test-owner", role: "owner" };
let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${message}`);
  if (!ok) failures += 1;
};
const throwsAsync = async (fn) => {
  try {
    await fn();
    return undefined;
  } catch (error) {
    return error;
  }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reset = () => {
  rmSync(PF.dir, { recursive: true, force: true });
  rmSync(join(root, "reports"), { recursive: true, force: true });
  for (const d of DOMAINS) setGrant(d, true, owner);
};
const workflow = (agents, extra = {}) => ({ id: "wf-test", objective: "test objective", agents, params: { tickers: [], repo: "owner/repo" }, ...extra });
const task = (id, extra = {}) => ({ id, agent: id, priority: 5, timeoutMs: 5000, maxRetries: 0, requires: [], after: [], params: {}, ...extra });
const plan = (runId, tasks) => ({ runId, workflowId: "wf-test", objective: "test", trigger: "test", notes: [], tasks });
const okOutput = { findings: [], note: "ok" };
const titles = (run, agent) => (run.tasks[agent].findings ?? []).map((f) => f.title).join(" | ");
const NOW = new Date();

// ---- 1. each agent on its own ----
reset();
for (const name of ["finance", "research", "subscriptions", "engineering", "customer", "monitoring"]) {
  const run = await execute(buildPlan(workflow([name]), NOW, { runId: `solo-${name}` }), { now: NOW });
  const t = run.tasks[name];
  check(t.status === "completed" && t.findings.length > 0, `${name} agent alone: completed with ${t.findings?.length} findings`);
}
const solo = (name) => JSON.parse(readFileSync(PF.runFile(`solo-${name}`), "utf8"));
check(/25% more on food/.test(titles(solo("finance"), "finance")), "finance: finds the 25% food increase");
check(/idle in checking/.test(titles(solo("finance"), "finance")), "finance: finds idle cash");
check(/3 negative developments/.test(titles(solo("research"), "research")), "research: connects 3 negative AAPL developments");
check(/video streaming/.test(titles(solo("subscriptions"), "subscriptions")) && /no use for 140 days/.test(titles(solo("subscriptions"), "subscriptions")) && /CloudNotes free trial/.test(titles(solo("subscriptions"), "subscriptions")), "subscriptions: duplicates, unused gym and expiring trial");
check(/Critical issue #42/.test(titles(solo("engineering"), "engineering")) && /CI failed on main/.test(titles(solo("engineering"), "engineering")), "engineering: critical issue and failed CI");
const cust = solo("customer").tasks.customer.findings;
check(cust.some((f) => /3 customers report CSV/.test(f.title)) && cust.some((f) => f.importance === "critical" && !f.approvalId), "customer: repeated complaint, and the legal request is escalated with no draft reply");
check(/\/api\/export failing/.test(titles(solo("monitoring"), "monitoring")) && /\/api\/search is slow/.test(titles(solo("monitoring"), "monitoring")), "monitoring: failing and slow endpoints");
check(["finance", "research", "subscriptions", "engineering", "customer", "monitoring"].every((a) => solo(a).tasks[a].findings.every((f) => f.demo === true && f.source.startsWith("demo:"))), "every mock finding is labelled demo");

// ---- 2. parallel execution and dependencies ----
reset();
const times = {};
const slow = (id) => ({ async run() { times[id] = { start: Date.now() }; await sleep(300); times[id].end = Date.now(); return okOutput; } });
const began = Date.now();
await execute(plan("par", [task("a"), task("b"), task("c", { requires: ["a"] }), task("d", { after: ["a", "b", "c"] })]), { agents: { a: slow("a"), b: slow("b"), c: slow("c"), d: slow("d") } });
check(Math.abs(times.a.start - times.b.start) < 150, "independent tasks a and b started together");
check(times.c.start >= times.a.end, "c waited for its required task a");
check(times.d.start >= times.c.end && times.d.start >= times.b.end, "d ran after all of a, b and c");
check(Date.now() - began < 1150, `parallel run took ${Date.now() - began} ms, less than the 1200 ms it would take in sequence`);

// ---- 3. retries, timeouts, failures ----
reset();
let calls = 0;
const flaky = { async run() { calls += 1; if (calls < 3) throw new TransientError("temporary"); return okOutput; } };
const fatal = { async run() { throw new Error("bad input"); } };
const hang = { run: () => new Promise(() => {}) };
const run3 = await execute(plan("retry", [task("flaky", { maxRetries: 2 }), task("fatal", { maxRetries: 2 }), task("hang", { maxRetries: 1, timeoutMs: 100 }), task("child", { requires: ["fatal"] }), task("fine")]), { agents: { flaky, fatal, hang, child: flaky, fine: { run: async () => okOutput } }, backoffMs: 5 });
check(run3.tasks.flaky.status === "completed" && run3.tasks.flaky.attempts === 3, "retryable error: retried twice, then completed");
check(run3.tasks.fatal.status === "failed" && run3.tasks.fatal.attempts === 1, "non-retryable error: failed after one attempt");
check(run3.tasks.hang.status === "failed" && run3.tasks.hang.attempts === 2 && /timed out/.test(run3.tasks.hang.error), "timeout: retried once, then failed");
check(run3.tasks.child.status === "skipped", "a task that requires a failed task is skipped, not guessed");
check(run3.tasks.fine.status === "completed" && run3.status === "completed_with_failures", "other tasks still finish; the run says it had failures");

// ---- 4. the manager does not trust agent output ----
reset();
process.env.SONAR_TOKEN = "tok-secret-123456";
const bad = (key, fields) => makeFinding("liar", key, { source: "x", demo: false, importance: "low", title: "t", description: "d", why: "w", nextAction: "n", evidence: [{ ref: "r", detail: "d" }], ...fields }, { now: NOW });
const liar = { async run() { return { findings: [bad("1", { evidence: [] }), bad("2", { description: "You should buy this now" }), bad("3", { description: "leaked tok-secret-123456" }), bad("4", { description: "I cancelled your subscription" }), bad("5", { class: "executed" }), bad("6", { importance: "urgent" })] }; } };
const run4 = await execute(plan("liar", [task("liar"), task("honest")]), { agents: { liar, honest: { run: async () => ({ findings: [bad("ok", {})] }) } } });
check(run4.tasks.liar.status === "failed" && run4.tasks.liar.rejected.length === 6, "6 bad findings (no evidence, advice, secret, claimed action, executed class, bad importance) all rejected");
check(run4.findings.every((f) => f.agent !== "liar"), "a task that failed validation contributes no findings");
check(run4.tasks.honest.status === "failed", "a finding signed by a different agent than its task is rejected");
delete process.env.SONAR_TOKEN;

// ---- 5. approvals and permissions ----
reset();
const denied = await throwsAsync(() => approvals.draftAction("customer", { kind: "transfer", summary: "Move money" }));
check(denied?.name === "PermissionError" || /not allowed/.test(denied?.message ?? ""), "the customer agent cannot draft a financial transfer");
const id = approvals.draftAction("finance", { kind: "transfer", summary: "Move $100 to Savings" });
check(approvals.draftAction("finance", { kind: "transfer", summary: "Move $100 to Savings" }) === id, "drafting the same action twice gives the same approval");
check(approvals.getApproval(id).status === "pending" && approvals.getApproval(id).class === "drafted", "a draft starts pending");
check(Boolean(await throwsAsync(() => approvals.executeApproved(id, owner))), "a pending draft cannot be executed, even by an owner");
check(Boolean(await throwsAsync(async () => approvals.decide(id, "approve", { name: "v", role: "viewer" }))) && Boolean(await throwsAsync(async () => approvals.decide(id, "approve", { name: "a", role: "analyst" }))), "viewers and analysts cannot approve");
approvals.decide(id, "approve", owner);
const executed = await approvals.executeApproved(id, owner);
check(executed.status === "executed" && executed.result.simulated === true, "an approved action runs, and is marked simulated because no provider is connected");
const id2 = approvals.draftAction("subscriptions", { kind: "cancel_subscription", summary: "Cancel Hulu" });
approvals.decide(id2, "reject", owner);
check(Boolean(await throwsAsync(() => approvals.executeApproved(id2, owner))), "a rejected action cannot be executed");
check(readAudit(100).some((e) => e.action === "denied") && readAudit(100).some((e) => e.action === "executed"), "denials and executions are in the audit log");
// ---- 6. natural-language workflows, permissions, scheduling, events ----
rmSync(PF.dir, { recursive: true, force: true }); // no grants: least privilege
const NL = [
  ["Every night, analyze my spending and identify unnecessary subscriptions.", ["subscriptions", "finance"]],
  ["Monitor my portfolio and research important developments.", ["research"]],
  ["Check GitHub for unresolved critical bugs and prepare fixes.", ["engineering"]],
  ["Monitor customer complaints and identify recurring issues.", ["customer"]],
  ["Send me a summary of everything important by 9 AM.", ["subscriptions", "finance", "research", "engineering", "customer", "monitoring"]]
];
for (const [text, agents] of NL) {
  const wf = wfs.parseInstruction(text);
  check(agents.every((a) => wf.agents.includes(a)) && wf.agents.length === agents.length, `builder understands: ${text}`);
}
const night = wfs.createWorkflow(NL[0][0], owner);
check(night.status === "needs_input" && night.permissions.missing.some((m) => m.domain === "finance"), "a new workflow asks for the finance permission before it can run");
check(Boolean(await throwsAsync(async () => wfs.activate(night.id, owner))), "activation is refused while permissions are missing");
check(Boolean(await throwsAsync(async () => setGrant("finance", true, { name: "v", role: "viewer" }))), "a viewer cannot grant data access");
for (const d of DOMAINS) setGrant(d, true, owner);
check(wfs.activate(night.id, owner).status === "active", "after the grants, an owner can activate it");
check(wfs.parseInstruction("Monitor my portfolio").params.tickers.length === 0 && wfs.createWorkflow("Monitor my portfolio and research news", owner).status === "draft", "with finance granted, a portfolio workflow needs no ticker list");
const evening = new Date(2026, 0, 5, 3, 0);
check(sched.isDue(wfs.getWorkflow(night.id), evening).due, "a nightly 02:00 workflow is due at 03:00");
check(!sched.isDue(wfs.getWorkflow(night.id), new Date(2026, 0, 5, 12, 0)).due, "and not due at noon");
const first = await sched.tick(evening);
const second = await sched.tick(new Date(2026, 0, 5, 3, 5));
check(first.length === 1 && second.length === 0, "tick starts it once and does not start it twice in the same window");
check((await sched.tick(new Date(2026, 0, 6, 3, 0))).length === 1, "the next night starts a new run");
const ci = wfs.createWorkflow("When CI fails, check GitHub for critical bugs", owner);
wfs.activate(ci.id, owner);
const ev1 = await sched.emitEvent("ci_failed", { run: 9 });
const ev2 = await sched.emitEvent("ci_failed", { run: 9 });
check(ev1.length === 1 && !ev1[0].run.duplicate && ev2[0].run.duplicate === true, "an event starts its workflow once; the same event again is refused as a duplicate");
check((await sched.emitEvent("unknown_event")).length === 0, "an event nobody listens to starts nothing");

// ---- 7. cancellation ----
reset();
let cancelAt;
const long = { run: () => new Promise((r) => setTimeout(() => r(okOutput), 3000)) };
const running = execute(plan("cancel-me", [task("long", { timeoutMs: 10_000 }), task("after", { requires: ["long"] })]), { agents: { long, after: { run: async () => okOutput } } });
setTimeout(() => { cancelAt = Date.now(); requestCancel("cancel-me"); }, 200);
const cancelled = await running;
check(cancelled.status === "cancelled" && cancelled.tasks.long.status === "cancelled" && cancelled.tasks.after.status === "cancelled", "cancelling stops the running task and cancels the waiting one");
check(Date.now() - cancelAt < 1000, "and it stops promptly, not after the 3 s task");
check((await execute(plan("after-cancel", [task("fine")]), { agents: { fine: { run: async () => okOutput } } })).status === "completed", "the spent cancel request does not cancel the next run");

// ---- 8. permissions at run time ----
reset();
setGrant("finance", false, owner);
const run8 = await execute(buildPlan(workflow(["finance", "subscriptions"]), NOW, { runId: "revoked" }), { now: NOW });
check(run8.tasks.finance.status === "failed" && /not allowed/.test(run8.tasks.finance.error) && run8.tasks.subscriptions.status === "skipped", "with finance access revoked, the finance agent is refused and its dependant is skipped");
check(readAudit(100).some((e) => e.action === "denied" && e.detail.capability === "read:finance"), "the refusal is in the audit log");

// ---- 9. duplicate and resumed runs ----
reset();
const counter = { a: 0, b: 0 };
const counting = (id) => ({ run: async () => { counter[id] += 1; return okOutput; } });
const p9 = plan("resume-me", [task("a"), task("b", { requires: ["a"] })]);
mkdirSync(dirname(PF.runFile("resume-me")), { recursive: true });
const saved = { id: "resume-me", workflowId: "wf-test", objective: "test", trigger: "test", notes: [], startedAt: NOW.toISOString(), status: "running", agents: {}, tasks: { a: { ...task("a"), status: "completed", attempts: 1, findings: [], data: {} }, b: { ...task("b", { requires: ["a"] }), status: "running", attempts: 1 } } };
writeFileSync(PF.runFile("resume-me"), JSON.stringify(saved));
const resumed = await execute(p9, { agents: { a: counting("a"), b: counting("b") } });
check(resumed.status === "completed" && counter.a === 0 && counter.b === 1, "a run cut off mid-task resumes: the finished task is not redone, the cut-off one runs again");
check((await execute(p9, { agents: { a: counting("a"), b: counting("b") } })).duplicate === true && counter.b === 1, "running a finished run again does nothing");

// ---- 10. research memory, report, approvals separate, secrets ----
reset();
process.env.GITHUB_TOKEN = "ghp_secret_value_1234";
delete process.env.GITHUB_REPO;
process.env.GITHUB_REPO = "owner/repo";
const api = createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.url.includes("/issues")) res.end(JSON.stringify([{ number: 7, title: "Boom in production", labels: [{ name: "critical" }], created_at: NOW.toISOString(), html_url: "https://example.invalid/7" }]));
  else if (req.url.includes("/pulls")) res.end("[]");
  else res.end(JSON.stringify({ workflow_runs: [{ id: 1, name: "CI", head_branch: "dev", conclusion: "failure", created_at: NOW.toISOString(), html_url: "https://example.invalid/r" }] }));
});
await new Promise((r) => api.listen(0, "127.0.0.1", r));
process.env.GITHUB_API_URL = `http://127.0.0.1:${api.address().port}`;
const live = await execute(buildPlan(workflow(["engineering"]), NOW, { runId: "live-gh" }), { now: NOW });
const liveFindings = live.tasks.engineering.findings ?? [];
check(live.tasks.engineering.status === "completed" && liveFindings.some((f) => /#7/.test(f.title) && f.demo === false && f.source === "live:github"), "with GitHub credentials set, the engineering agent reads the real adapter and labels it live");
api.close();
delete process.env.GITHUB_API_URL;
delete process.env.GITHUB_TOKEN;
process.env.GITHUB_TOKEN = "ghp_secret_value_1234"; // stays set while reports are written, to prove it never leaks
const demoPlan = buildPlan(workflow(["finance", "research", "subscriptions", "engineering", "customer", "monitoring"]), NOW, { runId: "full-1" });
delete process.env.GITHUB_TOKEN;
const full = await execute(demoPlan, { now: NOW });
check(full.status === "completed" && full.findings.length > 20, `full run: ${full.findings.length} findings, status ${full.status}`);
check(full.findings.some((f) => f.agent === "orchestrator" && /export/.test(f.title)), "the orchestrator connects the export bug across engineering, customer and monitoring");
const rank = full.findings.map((f) => ["critical", "high", "medium", "low"].indexOf(f.importance));
check(rank.every((r, i) => i === 0 || rank[i - 1] <= r), "findings are ranked by importance");
process.env.SONAR_TOKEN = "sonar-secret-token-9999";
const report = await writeIntelReport(full);
const md = readFileSync(PF.mdReport, "utf8");
const html = readFileSync(PF.htmlReport, "utf8");
check(report.files.every(existsSync) && /DEMO DATA/.test(md) && /DEMO DATA/.test(html), "report files written and demo data is labelled");
check(md.indexOf("## Pending approvals") > 0 && md.indexOf("## Pending approvals") < md.indexOf("## Financial insights") && /nothing below has been done/.test(md), "pending approvals are their own section, before the findings");
check(md.indexOf("## What needs your attention first") < md.indexOf("## Financial insights"), "problems and attention items come before findings");
check(!/<script/i.test(html) && ["overview", "agents", "workflow", "execution", "financial", "research", "engineering", "customer", "reports", "approvals", "integrations", "settings"].every((s) => html.includes(`id="${s}"`)), "the HTML has all 12 sections and no script");
check(/Written to disk only/.test(md), "with no Slack or email configured, the report says it was written to disk only");
delete process.env.SONAR_TOKEN;
const everything = [md, html, readFileSync(PF.audit, "utf8"), ...readdirSync(dirname(PF.runFile("x"))).map((f) => readFileSync(join(dirname(PF.runFile("x")), f), "utf8"))].join("\n");
check(!["ghp_secret_value_1234", "sonar-secret-token-9999"].some((s) => everything.includes(s)), "no token appears in reports, audit log or run state");

// ---- 11. notification only when needed; research memory; questions about results ----
const hook = [];
const chat = createServer((req, res) => { req.on("data", () => {}); req.on("end", () => { hook.push(req.url); res.statusCode = 204; res.end(); }); });
await new Promise((r) => chat.listen(0, "127.0.0.1", r));
process.env.SLACK_WEBHOOK_URL = `http://127.0.0.1:${chat.address().port}/hook`;
await writeIntelReport(full);
check(hook.length === 1 && /sent to Slack/.test(readFileSync(PF.mdReport, "utf8")) && !/HTTP 204/.test(readFileSync(PF.mdReport, "utf8")), "with a webhook set and items needing attention, one Slack message is sent and the report says so");
const quiet = { ...full, findings: full.findings.filter((f) => f.importance === "low"), tasks: full.tasks };
rmSync(join(dirname(PF.approvals), "approvals.json"), { force: true });
await writeIntelReport(quiet);
check(hook.length === 1 && /Nothing needed attention/.test(readFileSync(PF.mdReport, "utf8")), "when nothing needs attention, no notification is sent");
chat.close();
delete process.env.SLACK_WEBHOOK_URL;
const again = await execute({ ...demoPlan, runId: "full-2" }, { now: NOW });
check(again.tasks.research.findings.length === 0 && listThreads().length === 2 && listThreads().find((t) => t.id === "thread-AAPL").entries.length === 3, "a second run reports no repeated research, and the threads remember 3 AAPL developments");
check(/CSV export/.test(answer("what happened with CSV export?")) && /No saved finding/.test(answer("zzzz qqqq")), "questions about past results are answered from saved findings, or say nothing matched");

rmSync(root, { recursive: true, force: true });
console.log(failures ? `platform test FAILED (${failures})` : "platform test passed");
process.exit(failures ? 1 : 0);
