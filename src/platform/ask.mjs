// Questions about earlier results. This is keyword retrieval over saved findings, not a language model: it returns the
// best-matching findings with their source, reasoning and evidence, or says plainly that nothing matched.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "../store.mjs";
import { PF } from "./paths.mjs";

const STOP = new Set(["the", "a", "an", "is", "are", "was", "were", "my", "me", "what", "which", "did", "do", "about", "of", "on", "in", "to", "and", "for", "last", "night", "tell", "show", "why"]);
const words = (text) => String(text).toLowerCase().match(/[a-z0-9$]+/g)?.filter((w) => !STOP.has(w) && w.length > 1) ?? [];

function allFindings() {
  let files = [];
  try {
    files = readdirSync(join(PF.dir, "runs"));
  } catch {
    return [];
  }
  return files.flatMap((name) => (readJson(join(PF.dir, "runs", name), {}).findings ?? []).map((f) => ({ ...f, runId: name.replace(/\.json$/, "") })));
}

export function answer(question, limit = 3) {
  const terms = words(question);
  const scored = allFindings()
    .map((f) => ({ f, score: terms.filter((t) => words(`${f.title} ${f.description} ${f.tags.join(" ")} ${f.agent}`).includes(t)).length }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || String(b.f.timestamp).localeCompare(String(a.f.timestamp)));
  const seen = new Set();
  const top = scored.filter(({ f }) => !seen.has(f.title) && seen.add(f.title)).slice(0, limit);
  if (!top.length) return "No saved finding matches that question. Run a workflow first, or ask with different words.";
  return top.map(({ f }) => `${f.title}\n  ${f.description}\n  why: ${f.why}\n  source: ${f.source}; agent: ${f.agent}; run: ${f.runId}\n  evidence: ${f.evidence.map((e) => `${e.ref} (${e.detail})`).join("; ")}`).join("\n\n");
}
