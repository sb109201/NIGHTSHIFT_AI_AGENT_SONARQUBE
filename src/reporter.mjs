// Reporter: writes reports/morning-report.md, reports/morning-dashboard.html and (only when a webhook env var is
// already set) reports/morning-message.txt, which is then posted to that webhook. All come from the state files.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { FILES } from "./config.mjs";
import { renderDashboard } from "./dashboard.mjs";
import { writeComic } from "./comic.mjs";
import { deliverDigest } from "./digest.mjs";
import { deliverMessage } from "./message.mjs";
import { notifySolved } from "./solved.mjs";
import { deliverVoice } from "./voice.mjs";
import { STATUS_LABEL, collectReport } from "./report-data.mjs";
import { log } from "./store.mjs";

const bullet = (items, empty = "- none") => (items.length ? items.map((i) => `- ${i}`).join("\n") : empty);
const row = (a) => `\`${a.key}\` ${a.rule} at ${a.where} [${STATUS_LABEL[a.status]}]: ${a.note}`;

function attemptSection(model, title, status) {
  const rows = model.attempts.filter((a) => a.status === status).map((a) => (status === "dry_run" ? `${row(a)}\n  - command: \`${a.command}\`` : row(a)));
  return [`## ${title}`, bullet(rows), ""];
}

function renderMarkdown(model) {
  const c = model.counts;
  const merge = model.merge.known
    ? `- ready: **${model.merge.ready ? "yes" : "no"}** (gate: ${model.merge.gate ?? "n/a"}). ${model.merge.note}`
    : `- ready: **no**. ${model.merge.note}`;
  return [
    `# Morning report: shift ${model.shift.id}`,
    "",
    `Mode: **${model.mode.label}**. Issue source: **${model.source}**. ${model.sourceNote}`,
    "",
    `Issues found: ${c.found}. Picked for auto-fix: ${c.picked}. Fixed (gate OK): ${c.fixed}. Failed: ${c.failed}. Pending gate: ${c.pending}. Needs a human: ${c.needsHuman}. Dry-run only: ${c.dryRun}.`,
    "",
    "## What went wrong or needs a human (failed, interrupted, pending gate, needs a human)",
    bullet(model.problems),
    "",
    ...attemptSection(model, "Dry run: not attempted", "dry_run"),
    ...attemptSection(model, "Fixed (Tirion + SonarQube quality gate OK)", "fixed"),
    "## Merge readiness",
    merge,
    "",
    "## Stopped and resumed",
    bullet(model.timeline.map((t) => `${t.at}: ${t.text}`)),
    "",
    "## Honest notes",
    bullet(model.notes),
    ""
  ].join("\n");
}

export async function runReporter(config) {
  const model = collectReport(config);
  const chat = await deliverMessage(model);
  const email = await deliverDigest(model, config);
  const solved = await notifySolved();
  const sent = [chat.line, email.line, solved].filter(Boolean);
  const line = sent.length ? `${sent.join(" ")} Nothing else was sent.` : "Written to disk only: nothing was sent to Slack, email or voice.";
  const delivery = { line, file: [chat.file, email.file].filter(Boolean).join(" and ") };
  const voice = await deliverVoice(model);
  model.delivery = line;
  const comic = writeComic(model);
  model.notes.push(line, voice.line, comic.line);
  for (const failed of [chat, email]) if (failed.failed) model.problems.push(failed.line);
  if (solved.includes("NOT delivered")) model.problems.push(solved);
  mkdirSync(dirname(FILES.report), { recursive: true });
  writeFileSync(FILES.report, renderMarkdown(model));
  writeFileSync(FILES.dashboard, renderDashboard(model));
  log("reporter", `wrote ${FILES.report} and ${FILES.dashboard} and ${delivery.file}; ${delivery.line}`);
  return { report: FILES.report, dashboard: FILES.dashboard, fixed: model.counts.fixed, failed: model.counts.failed, needsHuman: model.counts.needsHuman };
}
