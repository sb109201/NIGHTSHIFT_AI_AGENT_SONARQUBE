// SonarQube gate: after Tirion edits, analyze and only treat a fix as done when the quality gate passes
// and the issue is no longer open. Nothing is marked merge-ready until then.
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { FILES } from "./config.mjs";
import { saveProgress } from "./memory.mjs";
import { log, sleep } from "./store.mjs";

function authHeaders(token) {
  return { Authorization: `Bearer ${token}`, Accept: "application/json" };
}

/** Current quality gate for the configured project. */
export async function fetchQualityGate(config) {
  const { host, token, projectKey } = config.sonar;
  const url = new URL(`${host}/api/qualitygates/project_status`);
  url.searchParams.set("projectKey", projectKey);
  const res = await fetch(url, { headers: authHeaders(token), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`quality gate HTTP ${res.status}`);
  const body = await res.json();
  return { status: body.projectStatus?.status ?? "NONE", conditions: body.projectStatus?.conditions ?? [] };
}

/** True when the issue key is still open on SonarQube Cloud. */
export async function isIssueOpen(config, issueKey) {
  const { host, token } = config.sonar;
  const url = new URL(`${host}/api/issues/search`);
  url.searchParams.set("issues", issueKey);
  const res = await fetch(url, { headers: authHeaders(token), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`issues search HTTP ${res.status}`);
  const body = await res.json();
  const issue = body.issues?.[0];
  if (!issue) return false;
  return !["CLOSED", "RESOLVED"].includes(issue.status) && issue.resolution !== "FIXED";
}

/** CI analysis cannot run while Automatic Analysis is on. Turn it off when the token can administer the project. */
export async function disableAutomaticAnalysis(config) {
  const { host, token, projectKey } = config.sonar;
  const res = await fetch(`${host}/api/autoscan/activation`, {
    method: "POST",
    headers: { ...authHeaders(token), "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ projectKey, enable: "false" }),
    signal: AbortSignal.timeout(30_000)
  });
  return { ok: res.ok || res.status === 204, status: res.status };
}

/** Upload a local analysis with @sonar/scan (uses sonar-project.properties + token). */
export function runSonarAnalysis(config, analysisCwd) {
  return new Promise((resolve) => {
    const args = [
      "--yes",
      "@sonar/scan",
      `-Dsonar.host.url=${config.sonar.host}`,
      `-Dsonar.organization=${config.sonar.organization}`,
      `-Dsonar.projectKey=${config.sonar.projectKey}`,
      `-Dsonar.token=${config.sonar.token}`
    ];
    // Resolve npx by absolute path (it lives next to the running node binary) rather than
    // relying on PATH, which a writable PATH entry could hijack (javascript:S4036 / CWE-426).
    const npx = join(dirname(process.execPath), process.platform === "win32" ? "npx.cmd" : "npx");
    log("gate", `running sonar analysis in ${analysisCwd}`);
    const child = spawn(npx, args, {
      cwd: analysisCwd,
      env: { ...process.env, SONAR_TOKEN: config.sonar.token },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    const keep = (chunk) => { out = (out + chunk).slice(-4000); };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => resolve({ code: null, out: error.message }));
    child.on("close", (code) => resolve({ code, out }));
  });
}

async function waitForGate(config, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = { status: "NONE", conditions: [] };
  while (Date.now() < deadline) {
    last = await fetchQualityGate(config);
    log("gate", `quality gate status: ${last.status}`);
    if (last.status === "OK" || last.status === "ERROR") return last;
    await sleep(5_000);
  }
  return last;
}

/**
 * For every Tirion edit still waiting on the gate: analyze, read the quality gate, confirm each issue
 * is closed. Writes state/merge-ready.json — ready only when the gate is OK and every pending edit passed.
 */
export async function settleQualityGate(config, fixes, { analysisCwd, timeoutMs = 180_000 } = {}) {
  const pending = Object.values(fixes).filter((f) => f.status === "edited_pending_gate");
  const merge = {
    checkedAt: new Date().toISOString(),
    ready: false,
    gate: null,
    note: "",
    allowedKeys: []
  };

  if (!pending.length) {
    merge.note = "no Tirion edits waiting on the SonarQube gate";
    await saveProgress(FILES.mergeReady, merge);
    return { merge, fixes };
  }

  if (!config.sonarConfigured) {
    for (const f of pending) {
      fixes[f.key] = {
        ...f,
        status: "failed",
        note: "Tirion edited the file, but SonarQube is not configured so the quality gate cannot pass; not merge-ready",
        endedAt: new Date().toISOString()
      };
    }
    merge.note = "SonarQube credentials missing; refused to mark merge-ready";
    await saveProgress(FILES.mergeReady, merge);
    return { merge, fixes };
  }

  try {
    const autoscan = await disableAutomaticAnalysis(config);
    log("gate", autoscan.ok
      ? "Automatic Analysis is off, so the CI quality gate can run"
      : `could not turn off Automatic Analysis (HTTP ${autoscan.status})`);
  } catch (error) {
    log("gate", `could not turn off Automatic Analysis (${error.message})`);
  }

  const analysis = await runSonarAnalysis(config, analysisCwd);
  if (analysis.code !== 0) {
    const blocked = /Automatic Analysis is enabled/i.test(analysis.out);
    const note = blocked
      ? "Tirion edited the file, but SonarQube refused the CI scan because Automatic Analysis is enabled; not merge-ready"
      : `Tirion edited the file, but sonar analysis failed (exit ${analysis.code}); not merge-ready`;
    for (const f of pending) {
      fixes[f.key] = {
        ...f,
        status: "failed",
        note,
        gateOutput: analysis.out.trim().slice(-500),
        endedAt: new Date().toISOString()
      };
    }
    merge.note = blocked
      ? "sonar analysis failed because Automatic Analysis is enabled"
      : `sonar analysis failed (exit ${analysis.code})`;
    await saveProgress(FILES.mergeReady, merge);
    return { merge, fixes };
  }

  await sleep(8_000);
  const gate = await waitForGate(config, timeoutMs);
  merge.gate = gate.status;

  if (gate.status !== "OK") {
    for (const f of pending) {
      fixes[f.key] = {
        ...f,
        status: "failed",
        note: `Tirion edited the file, but SonarQube quality gate is ${gate.status}; not merge-ready`,
        gate: gate.status,
        endedAt: new Date().toISOString()
      };
    }
    merge.note = `quality gate ${gate.status}; nothing is merge-ready`;
    await saveProgress(FILES.mergeReady, merge);
    return { merge, fixes };
  }

  for (const f of pending) {
    let stillOpen = false;
    try {
      stillOpen = await isIssueOpen(config, f.key);
    } catch (error) {
      fixes[f.key] = {
        ...f,
        status: "failed",
        note: `Tirion edited the file and the gate is OK, but could not re-check issue (${error.message}); not merge-ready`,
        gate: gate.status,
        endedAt: new Date().toISOString()
      };
      continue;
    }
    if (stillOpen) {
      fixes[f.key] = {
        ...f,
        status: "failed",
        note: "Tirion edited the file and the gate is OK, but the issue is still open on SonarQube; not merge-ready",
        gate: gate.status,
        endedAt: new Date().toISOString()
      };
    } else {
      fixes[f.key] = {
        ...f,
        status: "fixed",
        note: "Tirion edited the file; SonarQube quality gate OK; issue no longer open — merge-ready",
        gate: gate.status,
        endedAt: new Date().toISOString()
      };
      merge.allowedKeys.push(f.key);
    }
  }

  merge.ready = pending.every((p) => fixes[p.key]?.status === "fixed");
  merge.note = merge.ready
    ? `quality gate OK; ${merge.allowedKeys.length} fix(es) may be merged`
    : "quality gate checked; at least one issue is still open or unverified; not merge-ready";
  await saveProgress(FILES.mergeReady, merge);
  log("gate", merge.note);
  return { merge, fixes };
}
