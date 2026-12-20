// Redaction and output policy shared by the validator, the audit log and every report.
const SECRET_ENV = [
  "SONAR_TOKEN", "RESEND_API_KEY", "SLACK_WEBHOOK_URL", "DISCORD_WEBHOOK_URL", "GOOGLE_CHAT_WEBHOOK_URL", "GITHUB_TOKEN",
  "FLIP_MCP_TOKEN", "FINANCE_API_KEY", "MARKET_API_KEY", "DATABASE_URL", "REDIS_URL"
];
const SPECULATION = /\b(guaranteed|will definitely|certain to|sure thing|cannot lose)\b|\byou should (buy|sell)\b|\b(buy|sell) (it )?(now|immediately)\b/i;
const CLAIMS_ACTION = /\b(i|we) (have |already )?(cancelled|canceled|transferred|purchased|bought|sold|sent|paid)\b|\bhas been (cancelled|canceled|transferred|sent|paid)\b/i;

/** Removes configured secrets, bearer tokens and long digit runs (account numbers) from a string. */
export function redact(value) {
  let text = String(value ?? "");
  for (const name of SECRET_ENV) {
    const secret = process.env[name];
    if (secret && secret.length >= 6) text = text.split(secret).join("[redacted]");
  }
  return text.replace(/Bearer\s+[\w.~+/-]+/g, "Bearer [redacted]").replace(/\d{9,}/g, "[number]");
}

export function redactDeep(value) {
  if (typeof value === "string") return redact(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v)]));
  return value;
}

export const isSensitive = (text) => redact(text) !== String(text ?? "");
export const isSpeculative = (text) => SPECULATION.test(String(text ?? ""));
export const claimsAction = (text) => CLAIMS_ACTION.test(String(text ?? ""));
