// Approval queue. An agent may only DRAFT a sensitive action; a draft is pending until an owner approves it, and only an
// owner can then execute it. Nothing here moves money or contacts anyone: with no provider connected the "execution"
// is recorded as simulated, and the report says so.
import { createHash } from "node:crypto";
import { readJson, writeJson } from "../store.mjs";
import { audit } from "./audit.mjs";
import { PermissionError } from "./errors.mjs";
import { PF } from "./paths.mjs";
import { SENSITIVE_KINDS, assertAllowed, requireRole } from "./permissions.mjs";
import { redactDeep } from "./safety.mjs";

const EXECUTORS = new Map();

/** A real provider connection registers itself here; without one, execution is only simulated. */
export const registerExecutor = (kind, fn) => EXECUTORS.set(kind, fn);

export const listApprovals = () => Object.values(readJson(PF.approvals, {}));
export const pendingApprovals = () => listApprovals().filter((a) => a.status === "pending");

export function getApproval(id) {
  const found = readJson(PF.approvals, {})[id];
  if (!found) throw new Error(`no approval ${id}`);
  return found;
}

const save = (approval) => writeJson(PF.approvals, { ...readJson(PF.approvals, {}), [approval.id]: approval });

/** Idempotent: the same agent drafting the same action twice gets the same id and does not reopen a decided one. */
export function draftAction(agent, action, now = new Date()) {
  if (!SENSITIVE_KINDS.includes(action.kind)) throw new Error(`unknown action kind ${action.kind}`);
  assertAllowed(agent, `draft:${action.kind}`);
  const id = `ap-${createHash("sha256").update(`${agent}|${action.kind}|${action.summary}`).digest("hex").slice(0, 8)}`;
  const existing = readJson(PF.approvals, {})[id];
  if (existing) return existing.id;
  save(redactDeep({ id, class: "drafted", status: "pending", agent, kind: action.kind, summary: action.summary, detail: action.detail ?? {}, draftedAt: now.toISOString() }));
  audit(agent, "drafted", { id, kind: action.kind, summary: action.summary });
  return id;
}

export function decide(id, decision, actor) {
  requireRole(actor, "approve");
  const approval = getApproval(id);
  if (approval.status !== "pending") throw new Error(`approval ${id} is already ${approval.status}`);
  const next = { ...approval, status: decision === "approve" ? "approved" : "rejected", decidedBy: actor.name, decidedAt: new Date().toISOString() };
  save(next);
  audit(actor.name, `approval_${next.status}`, { id, kind: approval.kind });
  return next;
}

export async function executeApproved(id, actor) {
  requireRole(actor, "execute");
  const approval = getApproval(id);
  if (approval.status !== "approved") {
    audit(actor.name, "denied", { id, reason: `status is ${approval.status}, not approved` });
    throw new PermissionError(`approval ${id} is ${approval.status}; only an approved action can be executed`);
  }
  const executor = EXECUTORS.get(approval.kind);
  const result = executor
    ? await executor(approval)
    : { simulated: true, note: "No provider is connected for this action; nothing outside this repository was changed." };
  const done = { ...approval, status: "executed", executedBy: actor.name, executedAt: new Date().toISOString(), result: redactDeep(result) };
  save(done);
  audit(actor.name, "executed", { id, kind: approval.kind, simulated: Boolean(result.simulated) });
  return done;
}
