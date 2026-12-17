// Paths and environment for one night shift. Nothing here holds a secret; tokens are read from env at use.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = process.env.NIGHTSHIFT_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..");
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
  report: join(DIRS.reports, "morning-report.md")
};

const int = (name, fallback) => {
  const n = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function loadConfig() {
  const sonar = {
    token: process.env.SONAR_TOKEN,
    organization: process.env.SONAR_ORGANIZATION,
    projectKey: process.env.SONAR_PROJECT_KEY,
    host: (process.env.SONAR_HOST_URL || "https://sonarcloud.io").replace(/\/+$/, "")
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
