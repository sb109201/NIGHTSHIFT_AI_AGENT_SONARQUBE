// Planner: picks issues that are safe to auto-fix and hands each one to Tirion (headless, `tirion --prompt`).
// Progress is written to state/fixes.json around every Tirion call, so a killed shift never redoes a finished fix.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FILES, ROOT } from "./config.mjs";
import { settleQualityGate } from "./sonar-gate.mjs";
import { loadProgress, saveProgress } from "./memory.mjs";
import { restoreShiftOutputs, snapshotShiftOutputs } from "./protect.mjs";
import { log, sleep } from "./store.mjs";

const TERMINAL = new Set(["fixed", "failed", "needs_human", "dry_run"]);

// Rules whose fix is clear and local to one spot. Anything else is left to a human.
export const SAFE_RULES = new Set([
  "S1481", "S1854", "S1128", "S1116", "S1440", "S3504", "S2486", "S1186", "S4144", "S3358", "S6582", "S7764", "S8786"
]);
const SECURITY_TYPES = new Set(["VULNERABILITY", "SECURITY_HOTSPOT"]);

/** Returns a reason string when the issue must NOT be auto-fixed, else null. */
export function skipReason(issue) {
  if (SECURITY_TYPES.has(issue.type) || (issue.tags ?? []).some((t) => /security|cwe|owasp/i.test(t))) return "security issue: a human decides the fix";
  if (issue.severity === "BLOCKER") return "blocker severity: a human reviews it";
  if (!issue.file || !issue.line) return "no file/line: the fix is not local";
  if (/cognitive complexity/i.test(issue.message)) return "refactor, not a local fix";
  if (!SAFE_RULES.has(String(issue.rule).split(":").pop())) return "rule is not on the safe-to-auto-fix list";
  return null;
}

export async function runPlanner(config) {
  const existing = await loadProgress(FILES.plan);
  if (existing) {
    log("planner", `reusing saved plan: ${existing.picked.length} picked, ${existing.skipped.length} skipped`);
    return { picked: existing.picked.length, skipped: existing.skipped.length, reused: true };
  }
  const { issues } = await loadProgress(FILES.issues, { issues: [] });
  const picked = [];
  const skipped = [];
  for (const issue of issues) {
    const reason = skipReason(issue);
    if (reason) skipped.push({ key: issue.key, rule: issue.rule, reason });
    else if (picked.length >= config.maxFixes) skipped.push({ key: issue.key, rule: issue.rule, reason: `over the limit of ${config.maxFixes} fixes per night` });
    else picked.push(issue);
  }
  await saveProgress(FILES.plan, { plannedAt: new Date().toISOString(), picked, skipped });
  log("planner", `picked ${picked.length} of ${issues.length} issues; skipped ${skipped.length}`);
  for (const s of skipped) log("planner", `  skip ${s.key} (${s.rule}): ${s.reason}`);
  return { picked: picked.length, skipped: skipped.length, reused: false };
}

const quote = (s) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);

export function fixPrompt(issue) {
  return `Fix this SonarQube issue. Rule ${issue.rule} (${issue.severity} ${issue.type}) in ${issue.file} at line ${issue.line}: ${issue.message} ` +
    "Make the smallest local change that resolves it. Do not change behaviour or public API, do not touch other files, do not commit. " +
    "Do not restore, reset, checkout, or edit runs/, state/, or reports/. " +
    "Reply with one line saying what you changed.";
}

/** The exact argv handed to Tirion for one issue. */
export const tirionArgs = (issue) => ["-C", ROOT, "--prompt", fixPrompt(issue), "--mode", "build", "--access", "workspace", "--format", "text"];
export const tirionCommand = (config, issue) => [config.tirionBin, ...tirionArgs(issue)].map(quote).join(" ");

export function tirionAvailable(config) {
  const probe = spawnSync(config.tirionBin, ["--version"], { encoding: "utf8", timeout: 15_000 });
  return probe.error || probe.status !== 0 ? { ok: false, detail: probe.error?.message ?? `exit ${probe.status}` } : { ok: true, detail: probe.stdout.trim() };
}

let activeChild;
/** Called by the signal handler so SIGTERM does not leave a Tirion run orphaned. */
export function killActiveChild() {
  activeChild?.kill("SIGTERM");
}

function runTirion(config, issue) {
  return new Promise((resolve) => {
    const child = spawn(config.tirionBin, tirionArgs(issue), { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], timeout: config.fixTimeoutMs });
    activeChild = child;
    let out = "";
    const keep = (chunk) => { out = (out + chunk).slice(-2000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => resolve({ code: null, out: error.message }));
    child.on("close", (code, signal) => { activeChild = undefined; resolve({ code: code ?? (signal ? `signal ${signal}` : null), out }); });
  });
}

const fileHash = (file) => {
  const path = join(ROOT, file);
  return existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : null;
};

/**
 * Works through the plan one issue at a time.
 * Statuses: fixed | failed | needs_human | dry_run | started | edited_pending_gate.
 * Terminal statuses are skipped on resume. "started" redoes Tirion. "edited_pending_gate" skips Tirion and waits for the Sonar gate.
 * A fix is only "fixed" (merge-ready) after Tirion edits and the SonarQube quality gate passes with the issue closed.
 */
export async function runFixes(config) {
  const { picked = [] } = await loadProgress(FILES.plan, {});
  const fixes = await loadProgress(FILES.fixes, {});
  const save = () => saveProgress(FILES.fixes, fixes);
  const tirion = tirionAvailable(config);
  log("planner", `tirion: ${tirion.ok ? `available (${tirion.detail})` : `unavailable (${tirion.detail})`}; mode: ${config.live ? "live" : "dry run (Tirion is not asked to edit)"}`);
  let done = 0;
  for (const issue of picked) {
    const before = fixes[issue.key];
    if (before && TERMINAL.has(before.status)) {
      log("planner", `${issue.key}: already ${before.status}, not redoing`);
      continue;
    }
    if (before?.status === "edited_pending_gate") {
      log("planner", `${issue.key}: Tirion already edited; waiting for SonarQube gate`);
      continue;
    }
    const command = tirionCommand(config, issue);
    const entry = { key: issue.key, rule: issue.rule, file: issue.file, line: issue.line, command, attempts: (before?.attempts ?? 0) + 1, startedAt: new Date().toISOString() };
    if (before) log("planner", `${issue.key}: was interrupted mid-fix, running it again`);

    if (!tirion.ok) {
      fixes[issue.key] = { ...entry, status: "needs_human", note: `Tirion unavailable (${tirion.detail}); no-op checkpoint`, endedAt: new Date().toISOString() };
      log("planner", `${issue.key}: Tirion unavailable, marked needs human`);
    } else if (!config.live) {
      fixes[issue.key] = {
        ...entry,
        status: "dry_run",
        note: "dry run: would hand this to Tirion, then refuse merge until SonarQube quality gate OK",
        endedAt: new Date().toISOString()
      };
      log("planner", `${issue.key}: dry run, would run: ${command}`);
    } else {
      fixes[issue.key] = { ...entry, status: "started" };
      await save();
      log("planner", `${issue.key}: running ${command}`);
      const hashBefore = fileHash(issue.file);
      const snapshot = snapshotShiftOutputs();
      let result;
      try {
        result = await runTirion(config, issue);
      } finally {
        restoreShiftOutputs(snapshot);
      }
      const changed = fileHash(issue.file) !== hashBefore;
      if (result.code === 0 && changed) {
        fixes[issue.key] = {
          ...entry,
          status: "edited_pending_gate",
          exitCode: result.code,
          note: "Tirion edited the file; waiting for SonarQube quality gate before merge-ready",
          tirionOutput: result.out.trim().slice(-500)
        };
      } else {
        fixes[issue.key] = {
          ...entry,
          status: "failed",
          exitCode: result.code,
          note: result.code === 0 ? "Tirion exited 0 but did not change the file" : `Tirion exited ${result.code}`,
          tirionOutput: result.out.trim().slice(-500),
          endedAt: new Date().toISOString()
        };
      }
      log("planner", `${issue.key}: ${fixes[issue.key].status} (${fixes[issue.key].note})`);
    }
    await save();
    done += 1;
    if (config.stepDelayMs) await sleep(config.stepDelayMs);
  }

  if (Object.values(fixes).some((f) => f.status === "edited_pending_gate")) {
    log("planner", "settling SonarQube quality gate (no merge until it passes)");
    const settled = await settleQualityGate(config, fixes, { analysisCwd: ROOT });
    Object.assign(fixes, settled.fixes);
    await save();
  }

  const counts = Object.values(fixes).reduce((acc, f) => ({ ...acc, [f.status]: (acc[f.status] ?? 0) + 1 }), {});
  return { handled: done, counts };
}
