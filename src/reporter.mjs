// Reporter: writes reports/morning-report.md from what is on disk. It states only what the state files show.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FILES } from "./config.mjs";
import { log, readJson } from "./store.mjs";

const bullet = (items, empty = "- none") => (items.length ? items.join("\n") : empty);
const fix = (f) => `- \`${f.key}\` ${f.rule} at ${f.file}:${f.line}: ${f.note}`;

export function runReporter(config) {
  const shift = readJson(FILES.shift, {});
  const scan = readJson(FILES.issues, { issues: [], source: "none" });
  const plan = readJson(FILES.plan, { picked: [], skipped: [] });
  const fixes = Object.values(readJson(FILES.fixes, {}));
  const by = (status) => fixes.filter((f) => f.status === status);
  const issueByKey = new Map(scan.issues.map((i) => [i.key, i]));

  const needsHuman = [
    ...plan.skipped.map((s) => {
      const i = issueByKey.get(s.key);
      return `- \`${s.key}\` ${s.rule}${i ? ` at ${i.file}:${i.line}` : ""}: ${s.reason}`;
    }),
    ...by("needs_human").map(fix)
  ];
  const resumes = (shift.starts ?? []).filter((s) => s.mode === "resume");
  const stopped = (shift.signals ?? []).map((s) => `- ${s.at}: received ${s.signal} while ${s.step ? `running step \`${s.step}\`` : "between steps"}; progress was already on disk`);
  const started = (shift.starts ?? []).map((s) => `- ${s.at}: ${s.mode === "resume" ? `resumed (next steps: ${(s.nextSteps ?? []).join(", ") || "unknown"})` : "started fresh"} (pid ${s.pid})`);

  const lines = [
    `# Morning report: shift ${shift.runId ?? "unknown"}`,
    "",
    `Mode: **${config.live ? "live" : "dry run"}**. Issue source: **${scan.source}**. ${scan.note ?? ""}`,
    "",
    `Issues found: ${scan.issues.length}. Picked for auto-fix: ${plan.picked.length}. Fixed (gate OK): ${by("fixed").length}. Failed: ${by("failed").length}. Pending gate: ${by("edited_pending_gate").length}. Needs a human: ${needsHuman.length}. Dry-run only: ${by("dry_run").length}.`,
    "",
    "## Fixed (Tirion + SonarQube quality gate OK)",
    bullet(by("fixed").map(fix)),
    "",
    "## Failed",
    bullet(by("failed").map((f) => `${fix(f)}${f.tirionOutput ? ` (Tirion said: ${f.tirionOutput.split("\n").pop()})` : ""}`)),
    "",
    "## Waiting on SonarQube gate",
    bullet(by("edited_pending_gate").map(fix), "- none"),
    "",
    "## Dry run: not attempted",
    config.live ? "- none (live shift)" : bullet(by("dry_run").map((f) => `${fix(f)}\n  - command: \`${f.command}\``)),
    "",
    "## Merge readiness",
    (() => {
      const merge = readJson(FILES.mergeReady, null);
      if (!merge) return "- no gate check ran this shift";
      return `- ready: **${merge.ready ? "yes" : "no"}** (gate: ${merge.gate ?? "n/a"}). ${merge.note}`;
    })(),
    "",
    "## Stopped and resumed",
    bullet(started),
    resumes.length || stopped.length ? bullet(stopped, "- no signal was recorded for the stop (killed hard, or the process crashed)") : "- this shift was not interrupted",
    "",
    "## Needs a human",
    bullet(needsHuman),
    "",
    "## Honest notes",
    "- A fix is merge-ready only when Tirion edited the file, the SonarQube quality gate is OK, and the issue is no longer open.",
    "- Nothing is auto-merged. Merge only what `state/merge-ready.json` marks ready.",
    ...(config.live ? [] : ["- Dry run: nothing in this repository was edited. Run `npm run shift:live` for Tirion to apply fixes."]),
    ...(scan.source === "local" ? ["- The issues came from the built-in local list, not from a real SonarQube project."] : []),
    ""
  ];
  mkdirSync(dirname(FILES.report), { recursive: true });
  writeFileSync(FILES.report, lines.join("\n"));
  log("reporter", `wrote ${FILES.report}`);
  return { report: FILES.report, fixed: by("fixed").length, failed: by("failed").length, needsHuman: needsHuman.length };
}
