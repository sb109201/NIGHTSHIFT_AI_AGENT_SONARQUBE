// Short voice note: each agent reads one line. The script is always written to reports/morning-voice.txt. Audio is
// made only where the macOS `say` command exists, into reports/morning-voice.m4a. Nothing is played or sent, and the
// script holds counts and plain words only (no tokens, URLs or issue text).
import { execFile } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { promisify } from "node:util";
import { FILES } from "./config.mjs";

const run = promisify(execFile);
const SAY_TIMEOUT_MS = 30_000;
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function troubleLine(model) {
  const c = model.counts;
  const trouble = [
    c.failed && `${c.failed} failed`,
    c.interrupted && `${c.interrupted} interrupted`,
    c.pending && `${c.pending} waiting on the quality gate`,
    c.needsHuman && `${c.needsHuman} need a human`
  ].filter(Boolean);
  return trouble.length ? `Trouble first: ${trouble.join(", ")}.` : "No failures or open items are recorded in the state files.";
}

function modeLine(model) {
  if (model.nothingEdited) return "This was a dry run, so nothing was edited.";
  if (model.mode.live || model.mode.mixed) return "Tirion edited files in this shift. Check git diff before merging.";
  return "The mode is dry run, but the state shows Tirion already ran. Check git diff.";
}

export function buildVoiceScript(model) {
  const c = model.counts;
  const local = model.source === "local" ? " These are local demo issues, not a real SonarQube scan." : "";
  const stops = model.timeline.filter((t) => t.kind === "stop").length;
  const resumes = model.timeline.filter((t) => t.kind === "resume").length;
  return [
    `Scanner here. I found ${plural(c.found, "issue")}.${local}`,
    `Fixer here. I picked ${c.picked}. ${c.fixed} fixed with the quality gate OK. ${modeLine(model)}`,
    `Reporter here. ${troubleLine(model)}`,
    `Merge ready: ${model.merge.ready ? "yes" : "no"}. Nothing is auto merged. The shift had ${plural(stops, "stop")} and ${plural(resumes, "resume")}.`,
    "Full details are in the morning dashboard."
  ].join("\n");
}

/** Writes the script, then tries to render audio. Returns { file, line }; line is the honest note for the reports. */
export async function deliverVoice(model) {
  mkdirSync(dirname(FILES.voiceScript), { recursive: true });
  writeFileSync(FILES.voiceScript, `${buildVoiceScript(model)}\n`);
  rmSync(FILES.voice, { force: true }); // never leave an older shift's audio next to this shift's script
  try {
    await run("say", ["-o", FILES.voice, "-f", FILES.voiceScript], { timeout: SAY_TIMEOUT_MS });
    return { file: FILES.voice, line: "Voice note audio was written to disk. The dashboard can play it; it was not sent." };
  } catch {
    rmSync(FILES.voice, { force: true }); // a half-written file must not look like a finished note
    return { file: FILES.voiceScript, line: "Voice note script was written to disk; no audio was made (the say command is not available here)." };
  }
}
