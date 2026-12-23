// The Omega workflow: input -> scan -> plan -> fix -> report -> output. Omega saves a checkpoint after every
// step (superstep); the checkpoint saver below writes it to Omega memory and state/checkpoint.json before the next step starts.
import { AgentWorkflowRunner, OmegaRuntime, ToolRegistry, defineWorkflow, inputStep, outputStep, toolStep } from "@future-agi/omega-core";
import { tool } from "@future-agi/omega-sdk";
import { FILES } from "./config.mjs";
import { runScanner } from "./scanner.mjs";
import { runFixes, runPlanner } from "./planner.mjs";
import { runReporter } from "./reporter.mjs";
import { observe, saveProgress } from "./memory.mjs";
import { log, readJson } from "./store.mjs";

export const STEPS = ["scan", "plan", "fix", "report"];

// Each agent is a tool the workflow calls. Every one is idempotent: it reuses what it already saved on disk.
function createTools(config) {
  const agent = (name, description, execute) => tool({ name, description, inputSchema: {}, execute: async () => execute(config) });
  return [
    // Agent 1: Scanner.
    agent("scanner", "Scanner: read open SonarQube issues (or the local list) into state/issues.json.", runScanner),
    // Agent 2: Fixer. Two steps (pick, then fix) so the pick is saved before any Tirion call.
    agent("fixer_plan", "Fixer: pick the issues that are safe to auto-fix.", runPlanner),
    agent("fixer_fix", "Fixer: hand each picked issue to tirion --prompt, saving progress after every issue.", runFixes),
    // Not an agent: a plain closing step that summarises the state files.
    agent("report", "Write reports/morning-report.md from the state files.", runReporter)
  ];
}

export function nightShiftWorkflow() {
  return defineWorkflow({
    id: "tech-debt-night-crew",
    name: "Tech-debt night crew",
    steps: [
      inputStep(),
      toolStep("scan", "scanner"),
      toolStep("plan", "fixer_plan"),
      toolStep("fix", "fixer_fix"),
      toolStep("report", "report"),
      outputStep("final", { inputFrom: "nodes.report.content" })
    ]
  }).workflow;
}

/** Writes the checkpoint to disk (atomically) before the next step starts, and logs every step event. */
export function createRunner(config, { onStep } = {}) {
  const tools = new ToolRegistry();
  for (const definition of createTools(config)) tools.register(definition);
  const onEvent = async (event) => {
    if (event.kind === "workflow.step.started") {
      onStep?.(event.nodeId);
      log("workflow", `step ${event.nodeId} started`);
    } else if (event.kind === "workflow.step.finished") {
      log("workflow", `step ${event.nodeId} finished`);
      onStep?.(undefined);
    } else if (event.kind === "workflow.step.failed") {
      log("workflow", `step ${event.nodeId} FAILED: ${event.error}`);
    } else if (event.kind === "workflow.checkpointed") {
      await saveProgress(FILES.checkpoint, { workflowRunId: event.workflowRunId, checkpoint: event.checkpoint });
      const shift = readJson(FILES.shift, {});
      shift.completedSteps = event.checkpoint.completedNodeIds;
      await saveProgress(FILES.shift, shift);
      observe("checkpoint saved", { superstep: event.checkpoint.superstep, next: event.checkpoint.nextNodeIds });
      log("workflow", `checkpoint saved: superstep ${event.checkpoint.superstep}, next [${event.checkpoint.nextNodeIds.join(", ")}]`);
    }
  };
  // journal: false because the tools above are idempotent by design (they reuse saved state), so the
  // tool journal would add nothing and would refuse to resume a step that was killed mid-call.
  return new AgentWorkflowRunner({ runtime: new OmegaRuntime({ tools }), journal: false, onEvent });
}
