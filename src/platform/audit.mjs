// Append-only audit log (JSON lines). Every entry is redacted before it is written.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { PF } from "./paths.mjs";
import { redactDeep } from "./safety.mjs";

export function audit(actor, action, detail = {}) {
  mkdirSync(PF.dir, { recursive: true });
  const entry = redactDeep({ at: new Date().toISOString(), actor, action, detail });
  appendFileSync(PF.audit, `${JSON.stringify(entry)}\n`);
  return entry;
}

export function readAudit(limit = 200) {
  if (!existsSync(PF.audit)) return [];
  const lines = readFileSync(PF.audit, "utf8").split("\n").filter(Boolean).slice(-limit);
  return lines.map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return { at: "", actor: "audit", action: "unreadable_line", detail: {} };
    }
  });
}
