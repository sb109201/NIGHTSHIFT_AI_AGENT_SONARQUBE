// Roles, per-agent capabilities and data-domain grants. Least privilege: no domain is readable until an owner grants it,
// no agent holds an execute capability (agents can only suggest or draft), and every denial is audited.
import { readJson, writeJson } from "../store.mjs";
import { audit } from "./audit.mjs";
import { PermissionError } from "./errors.mjs";
import { PF } from "./paths.mjs";

export const DOMAINS = ["finance", "market", "github", "support", "system"];
export const DOMAIN_CAP = Object.fromEntries(DOMAINS.map((d) => [d, `read:${d}`]));

export const AGENT_CAPS = {
  finance: ["read:finance", "draft:transfer"],
  research: ["read:market", "read:finance"],
  subscriptions: ["read:finance", "draft:cancel_subscription"],
  engineering: ["read:github", "draft:open_pull_request"],
  customer: ["read:support", "draft:send_customer_reply"],
  monitoring: ["read:system"]
};
export const AGENT_DOMAINS = { finance: ["finance"], research: ["market", "finance"], subscriptions: ["finance"], engineering: ["github"], customer: ["support"], monitoring: ["system"] };

// Only an owner may approve, execute an approved action, or change grants. Analysts can read and draft; viewers read.
export const ROLE_PERMS = { owner: ["read", "draft", "approve", "execute", "configure"], analyst: ["read", "draft"], viewer: ["read"] };
export const SENSITIVE_KINDS = ["transfer", "trade", "purchase", "account_change", "cancel_subscription", "contact_provider", "send_customer_reply", "open_pull_request"];

export const getSettings = () => readJson(PF.settings, { grants: {} });

export function domainGranted(domain) {
  return Boolean(getSettings().grants[domain]);
}

export function requireRole(actor, permission) {
  if (ROLE_PERMS[actor?.role]?.includes(permission)) return;
  audit(actor?.name ?? "unknown", "denied", { role: actor?.role, permission });
  throw new PermissionError(`role ${actor?.role ?? "none"} may not ${permission}`);
}

export function setGrant(domain, on, actor) {
  requireRole(actor, "configure");
  if (!DOMAINS.includes(domain)) throw new Error(`unknown domain ${domain}; use one of ${DOMAINS.join(", ")}`);
  const settings = getSettings();
  if (on) settings.grants[domain] = { access: "read", by: actor.name, at: new Date().toISOString() };
  else delete settings.grants[domain];
  writeJson(PF.settings, settings);
  audit(actor.name, on ? "grant_read" : "revoke_read", { domain });
}

export function allowed(agent, capability) {
  if (!AGENT_CAPS[agent]?.includes(capability)) return false;
  return !capability.startsWith("read:") || domainGranted(capability.slice(5));
}

export function assertAllowed(agent, capability) {
  if (allowed(agent, capability)) return;
  audit(agent, "denied", { capability });
  throw new PermissionError(`${agent} agent is not allowed ${capability} (no capability, or the data domain is not granted)`);
}
