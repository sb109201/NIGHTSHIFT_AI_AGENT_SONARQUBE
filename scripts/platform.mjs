// NightShift platform CLI. Run with: npm run platform -- <command>   (role from NIGHTSHIFT_ROLE, default owner)
import { answer } from "../src/platform/ask.mjs";
import { decide, executeApproved, listApprovals } from "../src/platform/approvals.mjs";
import { requestCancel } from "../src/platform/orchestrator.mjs";
import { DOMAINS, setGrant } from "../src/platform/permissions.mjs";
import { emitEvent, runWorkflow, tick } from "../src/platform/scheduler.mjs";
import { activate, createWorkflow, describeWorkflow, getWorkflow, loadWorkflows, updateWorkflow } from "../src/platform/workflows.mjs";

const actor = { name: process.env.USER || "local-user", role: process.env.NIGHTSHIFT_ROLE || "owner" };
const [command, ...args] = process.argv.slice(2);

const DEMO_TEXT = "While I sleep, analyze my finances, monitor my selected investments, identify unnecessary subscriptions, check my GitHub repository for critical issues and prepare a report for tomorrow morning.";
const FULL_TEXT = `${DEMO_TEXT} Also monitor customer complaints and API health.`;

function patchFrom(pairs) {
  const patch = {};
  for (const pair of pairs) {
    const [key, value] = pair.split("=");
    patch[key] = key === "tickers" ? value.split(",").map((t) => t.trim().toUpperCase()) : value;
  }
  return patch;
}

async function demo(full) {
  console.log("DEMO: all data below is fictional sample data. The demo grants read access as the demo user so it can run end to end.\n");
  for (const domain of DOMAINS) setGrant(domain, true, actor);
  let wf = createWorkflow(full ? FULL_TEXT : DEMO_TEXT, actor);
  if (wf.questions.some((q) => q.id === "repo")) {
    console.log("No git remote was found, so the demo answers the repository question with the placeholder demo/sample-repo.");
    wf = updateWorkflow(wf.id, { repo: "demo/sample-repo" }, actor);
  }
  console.log(describeWorkflow(wf), "\n");
  activate(wf.id, actor);
  const { run, report } = await runWorkflow(getWorkflow(wf.id), new Date(), { force: true, trigger: "demo" });
  console.log(`run ${run.id}: ${run.status}`);
  for (const t of Object.values(run.tasks)) console.log(`  ${t.id.padEnd(14)} ${t.status.padEnd(10)} ${t.attempts} attempt(s)  ${t.note ?? t.error ?? ""}`);
  console.log(`\n${report.attention} item(s) need attention. ${report.delivery}\nopen reports/morning-intelligence.html   (pending approvals: npm run platform -- approvals)`);
}

const COMMANDS = {
  demo: () => demo(args.includes("--full")),
  build: () => console.log(describeWorkflow(createWorkflow(args.join(" "), actor))),
  workflows: () => Object.values(loadWorkflows()).forEach((w) => console.log(describeWorkflow(w), "\n")),
  set: () => console.log(describeWorkflow(updateWorkflow(args[0], patchFrom(args.slice(1)), actor))),
  grant: () => setGrant(args[0], true, actor),
  revoke: () => setGrant(args[0], false, actor),
  activate: () => console.log(describeWorkflow(activate(args[0], actor))),
  run: async () => console.log((await runWorkflow(getWorkflow(args[0]), new Date(), { force: true })).report),
  tick: async () => console.log(`started ${(await tick()).length} workflow(s)`),
  event: async () => console.log(`started ${(await emitEvent(args[0], { detail: args.slice(1).join(" ") })).length} workflow(s)`),
  cancel: () => requestCancel(args[0]),
  approvals: () => listApprovals().forEach((a) => console.log(`${a.id}  ${a.status.padEnd(9)} ${a.kind}  ${a.summary}`)),
  approve: () => console.log(decide(args[0], "approve", actor).status),
  reject: () => console.log(decide(args[0], "reject", actor).status),
  execute: async () => console.log((await executeApproved(args[0], actor)).result),
  ask: () => console.log(answer(args.join(" ")))
};

if (!COMMANDS[command]) {
  console.log(`commands: ${Object.keys(COMMANDS).join(", ")}`);
  process.exit(command ? 1 : 0);
}
try {
  await COMMANDS[command]();
} catch (error) {
  console.error(`error: ${error.message}`);
  process.exit(1);
}
