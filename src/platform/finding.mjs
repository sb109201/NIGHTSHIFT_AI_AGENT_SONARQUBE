// A finding is the unit every agent returns. The orchestrator validates each one before a task counts as complete.
import { createHash } from "node:crypto";
import { claimsAction, isSensitive, isSpeculative } from "./safety.mjs";

export const IMPORTANCE = ["critical", "high", "medium", "low"];
const TEXT_FIELDS = ["title", "description", "source", "nextAction", "why"];

export function makeFinding(agent, key, fields, ctx) {
  const id = createHash("sha256").update(`${agent}:${key}`).digest("hex").slice(0, 12);
  return { id, agent, timestamp: ctx.now.toISOString(), class: "suggestion", status: "proposed", tags: [], evidence: [], ...fields };
}

const missingText = (f) => TEXT_FIELDS.filter((k) => typeof f[k] !== "string" || !f[k].trim()).map((k) => `missing ${k}`);

function badEvidence(f) {
  const list = f.evidence;
  return !Array.isArray(list) || !list.length || list.some((e) => !e?.ref || !e?.detail);
}

/** Returns a list of reasons the finding must not be trusted; empty means it passed. */
export function validateFinding(f, agent) {
  const errors = missingText(f);
  if (f.agent !== agent) errors.push(`agent is ${f.agent}, expected ${agent}`);
  if (!IMPORTANCE.includes(f.importance)) errors.push(`importance ${f.importance} is not one of ${IMPORTANCE.join("/")}`);
  if (badEvidence(f)) errors.push("no evidence: every finding needs at least one evidence reference");
  if (f.class !== "suggestion" && f.class !== "drafted") errors.push(`class ${f.class} is not allowed: agents only suggest or draft`);
  if (f.class === "drafted" && !f.approvalId) errors.push("a drafted action needs an approval id");
  if (typeof f.demo !== "boolean") errors.push("demo flag missing");
  if (f.demo === true && !String(f.source).startsWith("demo")) errors.push("demo data must be labelled demo in its source");
  const text = [...TEXT_FIELDS.map((k) => f[k]), ...(Array.isArray(f.evidence) ? f.evidence.map((e) => e?.detail) : [])].join("\n");
  if (isSensitive(text)) errors.push("contains a secret or an account number");
  if (isSpeculative(text)) errors.push("presents speculation as fact or personal investment advice");
  if (claimsAction(text)) errors.push("claims an action was executed; agents may only suggest or draft");
  return errors;
}
