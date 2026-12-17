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
    `Issues found: ${scan.issues.length}. Picked for auto-fix: ${plan.picked.length}. Fixed: ${by("fixed").length}. Failed: ${by("failed").length}. Needs a human: ${needsHuman.length}. Dry-run only: ${by("dry_run").length}.`,
    "",
    "## Fixed",
    bullet(by("fixed").map(fix)),
    "",
    "## Failed",
    bullet(by("failed").map((f) => `${fix(f)}${f.tirionOutput ? ` (Tirion said: ${f.tirionOutput.split("\n").pop()})` : ""}`)),
    "",
    "## Dry run: not attempted",
    config.live ? "- none (live shift)" : bullet(by("dry_run").map((f) => `${fix(f)}\n  - command: \`${f.command}\``)),
    "",
    "## Stopped and resumed",
    bullet(started),
    resumes.length || stopped.length ? bullet(stopped, "- no signal was recorded for the stop (killed hard, or the process crashed)") : "- this shift was not interrupted",
    "",
    "## Needs a human",
    bullet(needsHuman),
    "",
    "## Honest notes",
    "- A fix counts as done only when Tirion exited 0 and the file changed. Run the SonarQube scan again to confirm the issue is gone.",
    ...(config.live ? [] : ["- Dry run: nothing in this repository was edited. Run `npm run shift:live` for Tirion to apply fixes."]),
    ...(scan.source === "local" ? ["- The issues came from the built-in local list, not from a real SonarQube project."] : []),
    ""
  ];
  mkdirSync(dirname(FILES.report), { recursive: true });
  writeFileSync(FILES.report, lines.join("\n"));
  log("reporter", `wrote ${FILES.report}`);
  return { report: FILES.report, fixed: by("fixed").length, failed: by("failed").length, needsHuman: needsHuman.length };
}
