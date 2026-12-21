// Scanner: reads open SonarQube issues, or falls back to a deterministic local list so the shift can run
// and be demoed with no credentials. Output goes to state/issues.json.
import { FILES } from "./config.mjs";
import { loadProgress, saveProgress } from "./memory.mjs";
import { log } from "./store.mjs";

// The local fallback. Lines point at demo/legacy.js; the list is fixed so every dry run is the same.
export const LOCAL_ISSUES = [
  { key: "local-1", rule: "javascript:S1481", severity: "MINOR", type: "CODE_SMELL", file: "demo/legacy.js", line: 7, message: "Remove the declaration of the unused 'unused' variable.", tags: ["unused"] },
  { key: "local-2", rule: "javascript:S1440", severity: "MAJOR", type: "BUG", file: "demo/legacy.js", line: 8, message: "Replace this '==' with '===' (use strict equality).", tags: ["suspicious"] },
  { key: "local-3", rule: "javascript:S2486", severity: "MINOR", type: "CODE_SMELL", file: "demo/legacy.js", line: 13, message: "Handle this exception or don't catch it at all.", tags: ["error-handling"] },
  { key: "local-4", rule: "javascript:S2068", severity: "BLOCKER", type: "VULNERABILITY", file: "demo/legacy.js", line: 4, message: "Review this potentially hard-coded password.", tags: ["cwe", "owasp-a2", "security"] },
  { key: "local-5", rule: "javascript:S5332", severity: "CRITICAL", type: "SECURITY_HOTSPOT", file: "demo/legacy.js", line: 18, message: "Using http protocol is insecure. Use https instead.", tags: ["cwe", "security"] },
  { key: "local-6", rule: "javascript:S3776", severity: "CRITICAL", type: "CODE_SMELL", file: "demo/legacy.js", line: 21, message: "Refactor this function to reduce its Cognitive Complexity from 16 to the 15 allowed.", tags: ["brain-overload"] }
];

async function fetchSonarIssues({ token, organization, projectKey, host }) {
  const issues = [];
  for (let page = 1; page <= 5; page += 1) {
    const url = new URL(`${host}/api/issues/search`);
    url.search = new URLSearchParams({ organization, componentKeys: projectKey, resolved: "false", statuses: "OPEN,CONFIRMED,REOPENED", ps: "100", p: String(page) }).toString();
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`SonarQube answered HTTP ${res.status} for ${url.pathname}`);
    const body = await res.json();
    for (const i of body.issues ?? []) {
      issues.push({
        key: i.key,
        rule: i.rule,
        severity: i.severity,
        type: i.type,
        file: String(i.component ?? "").replace(`${projectKey}:`, ""),
        line: i.line ?? i.textRange?.startLine ?? null,
        message: i.message,
        tags: i.tags ?? []
      });
    }
    if (page * 100 >= (body.paging?.total ?? 0)) break;
  }
  return issues;
}

/** Idempotent: if state/issues.json already exists (the step ran before a crash), it is reused. */
export async function runScanner(config) {
  const existing = await loadProgress(FILES.issues);
  if (existing) {
    log("scanner", `reusing ${existing.issues.length} saved issues from ${existing.source}`);
    return { source: existing.source, count: existing.issues.length, reused: true };
  }
  let source = "local";
  let issues = LOCAL_ISSUES;
  let note = "SonarQube not configured (needs SONAR_TOKEN, SONAR_ORGANIZATION, SONAR_PROJECT_KEY); using the local deterministic issue list.";
  if (config.sonarConfigured) {
    try {
      issues = await fetchSonarIssues(config.sonar);
      source = `sonarqube:${config.sonar.host}`;
      note = `read open issues for ${config.sonar.projectKey}`;
    } catch (error) {
      note = `SonarQube read failed (${error.message}); fell back to the local issue list.`;
    }
  }
  await saveProgress(FILES.issues, { scannedAt: new Date().toISOString(), source, note, issues });
  log("scanner", `${issues.length} issues from ${source}. ${note}`);
  return { source, count: issues.length, reused: false };
}
