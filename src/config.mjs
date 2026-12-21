// Paths and environment for one night shift. Nothing here holds a secret; tokens are read from env at use.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Treat blank NIGHTSHIFT_ROOT as unset (dotenv / --env-file often set KEY= to "").
export const ROOT = (process.env.NIGHTSHIFT_ROOT || "").trim() || join(dirname(fileURLToPath(import.meta.url)), "..");
export const DIRS = {
  state: join(ROOT, "state"),
  runs: join(ROOT, "runs"),
  reports: join(ROOT, "reports")
};
export const FILES = {
  shift: join(DIRS.state, "shift.json"), // run id, starts/resumes, signals, status
  checkpoint: join(DIRS.state, "checkpoint.json"), // Omega workflow checkpoint, written after every step
  issues: join(DIRS.state, "issues.json"), // Scanner output
  plan: join(DIRS.state, "plan.json"), // Planner's picks and the reason for each skip
  fixes: join(DIRS.state, "fixes.json"), // per-issue fix progress, written around every Tirion call
  mergeReady: join(DIRS.state, "merge-ready.json"), // only true when SonarQube quality gate OK after Tirion
  memory: join(DIRS.state, "omega-memory.json"), // @future-agi/omega-memory FileMemoryStore: durable shift progress
  memoryEvents: join(DIRS.state, "omega-events.jsonl"), // hash-chained Omega memory event log
  watch: join(DIRS.state, "watch.json"), // supervisor pid and current shift child pid
  report: join(DIRS.reports, "morning-report.md"),
  dashboard: join(DIRS.reports, "morning-dashboard.html"), // paged view of the same state
  digest: join(DIRS.reports, "morning-digest.txt"), // email digest, always written; emailed only when configured
  comic: join(DIRS.reports, "morning-comic.html"), // tap-through night recap, always written, never sent
  voiceScript: join(DIRS.reports, "morning-voice.txt"), // what the agents read out
  voice: join(DIRS.reports, "morning-voice.m4a"), // audio, only where the macOS say command exists
  message: join(DIRS.reports, "morning-message.txt") // only written when a webhook env var is already set
};

const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Strip trailing / without a backtracking regex (avoids javascript:S8786). */
function stripTrailingSlashes(value) {
  let host = value;
  while (host.endsWith("/")) host = host.slice(0, -1);
  return host;
}

export function loadConfig() {
  const sonar = {
    token: process.env.SONAR_TOKEN,
    organization: process.env.SONAR_ORGANIZATION,
    projectKey: process.env.SONAR_PROJECT_KEY,
    host: stripTrailingSlashes(process.env.SONAR_HOST_URL || "https://sonarcloud.io")
  };
  return {
    sonar,
    sonarConfigured: Boolean(sonar.token && sonar.organization && sonar.projectKey),
    live: process.env.NIGHTSHIFT_LIVE === "1", // false = dry run: Tirion is checked but never asked to edit
    maxFixes: int("NIGHTSHIFT_MAX_FIXES", 5),
    fixTimeoutMs: int("NIGHTSHIFT_FIX_TIMEOUT_MS", 600_000),
    stepDelayMs: int("NIGHTSHIFT_STEP_DELAY_MS", 0), // slows each fix so the pull-the-plug test has time to kill
    tirionBin: process.env.TIRION_BIN || "tirion"
  };
}
