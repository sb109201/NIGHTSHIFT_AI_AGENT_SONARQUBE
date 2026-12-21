// Short email digest with a link for every issue the shift touched. It is always written to reports/morning-digest.txt
// (first line is the subject). It is emailed only when RESEND_API_KEY, DIGEST_EMAIL_TO and DIGEST_EMAIL_FROM are all
// set, and delivery is claimed only after the API answers 2xx. The API key and the address are never written anywhere.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DIRS, FILES, ROOT } from "./config.mjs";
import { STATUS_LABEL } from "./report-data.mjs";

const SEND_TIMEOUT_MS = 10_000;
const EDITED = new Set(["fixed", "edited_pending_gate"]);

// Repo metadata is read straight from the .git directory rather than by shelling out to the git
// binary, so the digest never executes an OS command (no PATH-hijacking; SonarQube S4036 / CWE-426,
// CWE-427). A missing or unreadable file degrades gracefully to "no GitHub links".
function readGitFile(name) {
  try {
    return readFileSync(join(ROOT, ".git", name), "utf8");
  } catch {
    return ""; // not a git checkout, or unreadable
  }
}

/** The branch recorded in .git/HEAD, or "" when detached or not a checkout. */
function gitBranch() {
  const head = readGitFile("HEAD").trim();
  const ref = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
  return ref ? ref[1].trim() : "";
}

/** The "origin" remote URL from .git/config, or "" when absent. */
function gitOriginUrl() {
  const config = readGitFile("config");
  const section = /\[remote "origin"\]([\s\S]*?)(?:\n\[|$)/.exec(config);
  if (!section) return "";
  const url = /^\s*url\s*=\s*(.+)$/m.exec(section[1]);
  return url ? url[1].trim() : "";
}

/** https://github.com/owner/repo from any GitHub remote; credentials in the remote URL are dropped. */
export function githubBase() {
  const remote = gitOriginUrl();
  const at = remote.indexOf("github.com");
  if (at < 0) return undefined;
  let path = remote.slice(at + "github.com".length + 1); // skips ":" or "/"
  if (path.endsWith(".git")) path = path.slice(0, -4);
  return `https://github.com/${path}`;
}

function linkers(model, config) {
  const base = githubBase();
  const branch = gitBranch() || "main";
  const sonar = model.source.startsWith("sonarqube") && config.sonar.projectKey ? config.sonar.host : undefined;
  return {
    file: (where) => {
      const cut = where.lastIndexOf(":");
      return base ? `${base}/blob/${branch}/${where.slice(0, cut)}#L${where.slice(cut + 1)}` : undefined;
    },
    issue: (key) => (sonar ? `${sonar}/project/issues?id=${encodeURIComponent(config.sonar.projectKey)}&open=${encodeURIComponent(key)}` : undefined),
    branch
  };
}

function issueLines(a, link) {
  const urls = [link.file(a.where) && `file: ${link.file(a.where)}`, link.issue(a.key) && `SonarQube: ${link.issue(a.key)}`].filter(Boolean);
  return [`- ${a.rule} at ${a.where} [${STATUS_LABEL[a.status]}]`, ...urls.map((u) => `  ${u}`)];
}

export function buildDigest(model, config) {
  const link = linkers(model, config);
  const c = model.counts;
  const edited = model.attempts.filter((a) => EDITED.has(a.status));
  const untouched = model.attempts.filter((a) => !EDITED.has(a.status));
  const subject = `Night Shift ${model.mode.label}: ${c.fixed} fixed (gate OK), ${c.failed} failed, ${c.needsHuman} need a human`;
  const body = [
    `Shift ${model.shift.id}. Source: ${model.source}${model.source === "local" ? " (not a real SonarQube scan)" : ""}.`,
    `Merge-ready: ${model.merge.ready ? "yes" : "no"}. Nothing is auto-merged.`,
    "",
    "Went wrong or needs a human:",
    ...(model.problems.length ? model.problems.slice(0, 5).map((p) => `- ${p}`) : ["- nothing is recorded in the state files"]),
    "",
    "Changes Tirion made (check git diff before merging):",
    ...(edited.length ? edited.flatMap((a) => issueLines(a, link)) : ["- none: no edit is recorded in the state files"]),
    "",
    "Issues with no change:",
    ...(untouched.length ? untouched.flatMap((a) => issueLines(a, link)) : ["- none"]),
    "",
    `Fixes are not committed. GitHub links show the file on ${link.branch}, not the uncommitted change.`,
    `Dashboard: ${pathToFileURL(FILES.dashboard)} (on the machine that ran the shift)`,
    `Logs: ${pathToFileURL(DIRS.runs)}`
  ].join("\n");
  return { subject, body };
}

export async function send({ subject, body }) {
  const { RESEND_API_KEY: key, DIGEST_EMAIL_TO: to, DIGEST_EMAIL_FROM: from } = process.env;
  if (!key || !to || !from) return undefined;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ from, to: to.split(",").map((s) => s.trim()), subject, text: body }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS)
    });
    return { ok: response.ok, detail: `HTTP ${response.status}` };
  } catch (error) {
    // error.message could echo request details, so only a fixed description is kept.
    return { ok: false, detail: error.name === "TimeoutError" ? "timed out" : "request failed" };
  }
}

/** Writes the digest and emails it when configured. Returns { file, line, failed }; line is "" when no email was tried. */
export async function deliverDigest(model, config) {
  const digest = buildDigest(model, config);
  mkdirSync(dirname(FILES.digest), { recursive: true });
  writeFileSync(FILES.digest, `Subject: ${digest.subject}\n\n${digest.body}\n`);
  const result = await send(digest);
  if (!result) return { file: FILES.digest, line: "", failed: false };
  return { file: FILES.digest, line: result.ok ? `Email digest sent (${result.detail}).` : `Email digest NOT delivered (${result.detail}).`, failed: !result.ok };
}
