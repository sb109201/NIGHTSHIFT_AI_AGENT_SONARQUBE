// Where the platform layer keeps its state. Everything lives under state/platform so the Sonar crew's files are untouched.
import { join } from "node:path";
import { DIRS } from "../config.mjs";

const dir = join(DIRS.state, "platform");

export const PF = {
  dir,
  history: join(dir, "history.json"), // one summary per run: the workflow execution history
  audit: join(dir, "audit.jsonl"), // append-only, redacted
  approvals: join(dir, "approvals.json"),
  threads: join(dir, "threads.json"), // persistent research threads
  workflows: join(dir, "workflows.json"),
  settings: join(dir, "settings.json"), // permission grants
  cancel: join(dir, "cancel.json"),
  runFile: (runId) => join(dir, "runs", `${String(runId).replace(/[^\w.-]/g, "_")}.json`),
  mdReport: join(DIRS.reports, "morning-intelligence.md"),
  htmlReport: join(DIRS.reports, "morning-intelligence.html"),
  textDigest: join(DIRS.reports, "morning-intelligence.txt")
};
