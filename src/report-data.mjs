// One plain model of the night, built from the state files only. The markdown report, the HTML dashboard and the
// chat message all read this model, so they cannot disagree. Nothing here is invented: no state file, no claim.
import { FILES } from "./config.mjs";
import { readJson } from "./store.mjs";

export const STATUS_ORDER = ["failed", "needs_human", "started", "edited_pending_gate", "dry_run", "fixed"];
export const STATUS_LABEL = {
  failed: "failed",
  needs_human: "needs a human",
  started: "interrupted",
  edited_pending_gate: "pending gate",
  dry_run: "dry run only",
  fixed: "fixed (gate OK)"
};

/** Text from state or Tirion output can reach a report; never let the Sonar token through. */
export function clean(value) {
  const token = process.env.SONAR_TOKEN;
  const text = String(value ?? "");
  return token ? text.split(token).join("[redacted]") : text;
}

function toAttempt(f) {
  return {
    key: f.key,
    rule: f.rule,
    where: `${f.file}:${f.line}`,
    status: f.status ?? "started",
    note: clean(f.note ?? "cut off mid-call; it runs again on the next start"),
    output: clean(f.tirionOutput ?? f.gateOutput ?? "").trim(),
    command: clean(f.command ?? "")
  };
}

const rank = (a) => STATUS_ORDER.indexOf(a.status);

function toNeedsHuman(plan, issueByKey, attempts) {
  const skipped = plan.skipped.map((s) => {
    const issue = issueByKey.get(s.key);
    return { key: s.key, rule: s.rule, where: issue ? `${issue.file}:${issue.line}` : "unknown location", reason: clean(s.reason) };
  });
  const stuck = attempts.filter((a) => a.status === "needs_human").map((a) => ({ key: a.key, rule: a.rule, where: a.where, reason: a.note }));
  return [...skipped, ...stuck];
}

function toTimeline(shift) {
  const how = (s) => {
    if (s.mode === "resume") return `resumed (next steps: ${(s.nextSteps ?? []).join(", ") || "unknown"})`;
    return s.mode === "restart" ? "restarted" : "started fresh";
  };
  const starts = (shift.starts ?? []).map((s) => ({ at: s.at, kind: s.mode, text: `${how(s)} (pid ${s.pid})` }));
  const stops = (shift.signals ?? []).map((s) => ({
    at: s.at,
    kind: "stop",
    text: `received ${s.signal} while ${s.step ? `running step \`${s.step}\`` : "between steps"}; progress was already on disk`
  }));
  return [...starts, ...stops].sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

function toMode(shift, config) {
  const seen = new Set((shift.starts ?? []).map((s) => s.live).filter((v) => typeof v === "boolean"));
  if (!seen.size) seen.add(config.live); // older state: the mode the report is written under
  if (seen.size > 1) return { label: "mixed (live and dry run)", live: true, mixed: true };
  const live = [...seen][0];
  return { label: live ? "live" : "dry run", live, mixed: false };
}

function toMerge(fixedCount) {
  const merge = readJson(FILES.mergeReady, null);
  if (!merge) return { known: false, ready: false, gate: null, note: "no gate check ran this shift" };
  // Ready only when the gate file says so and at least one fix really is marked fixed.
  return { known: true, ready: merge.ready === true && fixedCount > 0, gate: merge.gate ?? null, note: clean(merge.note) };
}

function toProblems({ attempts, needsHuman, merge, timeline, mode, tirionRan }) {
  const line = (a) => `\`${a.key}\` ${a.rule} at ${a.where}: ${a.note}`;
  const out = [];
  for (const a of attempts.filter((x) => x.status === "failed")) out.push(`Failed: ${line(a)}`);
  for (const a of attempts.filter((x) => x.status === "started")) out.push(`Interrupted: ${line(a)}`);
  for (const a of attempts.filter((x) => x.status === "edited_pending_gate")) out.push(`Not fixed yet, waiting on the quality gate: ${line(a)}`);
  for (const h of needsHuman) out.push(`Needs a human: \`${h.key}\` ${h.rule} at ${h.where}: ${h.reason}`);
  if (merge.known && !merge.ready) out.push(`Not merge-ready: ${merge.note}`);
  const resumed = timeline.some((t) => t.kind === "resume");
  if (resumed && !timeline.some((t) => t.kind === "stop")) out.push("The shift was resumed but no stop signal was recorded (killed hard, or the process crashed).");
  if (!mode.live && tirionRan) out.push("The current mode is dry run, but the state shows Tirion was already run on some issues, so this report does not claim nothing was edited. Check `git diff`.");
  return out;
}

function toNotes({ mode, tirionRan, source }) {
  const notes = [
    "A fix is merge-ready only when Tirion edited the file, the SonarQube quality gate is OK, and the issue is no longer open.",
    "Tirion exiting 0 without changing the file is a failure. A quality gate that is not OK means not fixed.",
    "Nothing is auto-merged. Merge only what `state/merge-ready.json` marks ready.",
    "This report only states what the state files show."
  ];
  if (!mode.live && !tirionRan) notes.push("Dry run: nothing in this repository was edited. Run `npm run shift:live` for Tirion to apply fixes.");
  if (mode.mixed) notes.push("Mixed mode: part of this shift ran live and part ran as a dry run. Check `git diff` for what changed.");
  if (source === "local") notes.push("The issues came from the built-in local list (demo/legacy.js), not from a real SonarQube scan.");
  return notes;
}

export function collectReport(config) {
  const shift = readJson(FILES.shift, {});
  const scan = readJson(FILES.issues, { issues: [], source: "none" });
  const plan = readJson(FILES.plan, { picked: [], skipped: [] });
  const attempts = Object.values(readJson(FILES.fixes, {})).map(toAttempt).sort((a, b) => rank(a) - rank(b));
  const issueByKey = new Map(scan.issues.map((i) => [i.key, i]));
  const count = (status) => attempts.filter((a) => a.status === status).length;
  const needsHuman = toNeedsHuman(plan, issueByKey, attempts);
  const timeline = toTimeline(shift);
  const mode = toMode(shift, config);
  const merge = toMerge(count("fixed"));
  // Tirion ran if any attempt recorded an exit code or reached an edit/gate state.
  const tirionRan = Object.values(readJson(FILES.fixes, {})).some((f) => f.exitCode !== undefined || ["edited_pending_gate", "fixed"].includes(f.status));
  const counts = {
    found: scan.issues.length,
    picked: plan.picked.length,
    fixed: count("fixed"),
    failed: count("failed"),
    pending: count("edited_pending_gate"),
    needsHuman: needsHuman.length,
    dryRun: count("dry_run"),
    interrupted: count("started")
  };
  return {
    shift: { id: shift.runId ?? "unknown", startedAt: shift.startedAt, endedAt: shift.endedAt },
    mode,
    source: scan.source,
    sourceNote: clean(scan.note ?? ""),
    counts,
    merge,
    attempts,
    needsHuman,
    timeline,
    nothingEdited: !mode.live && !tirionRan,
    problems: toProblems({ attempts, needsHuman, merge, timeline, mode, tirionRan }),
    notes: toNotes({ mode, tirionRan, source: scan.source })
  };
}
