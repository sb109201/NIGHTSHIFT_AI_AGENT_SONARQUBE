// Starts the overnight GitHub Actions job. cron-job.org is the 02:00 IST starter; this script is the same dispatch for a manual check.
// GitHub's own schedule cannot be trusted to start on the minute.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = process.env.GITHUB_REPO || "sb109201/NIGHTSHIFT_AI_AGENT_SONARQUBE";
const workflow = process.env.GITHUB_WORKFLOW || "overnight.yml";
const ref = process.env.GITHUB_REF_NAME || "main";

export async function startOvernight() {
  const token = process.env.GITHUB_DISPATCH_TOKEN || process.env.GITHUB_TOKEN || "";
  if (!token) {
    throw new Error("GITHUB_DISPATCH_TOKEN is missing; overnight cannot be started.");
  }

  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "nightshift-overnight-dispatch"
  };

  const api = (path, options = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, {
    ...options,
    headers: { ...headers, ...(options.headers ?? {}) }
  });

  const runsResponse = await api(`/actions/workflows/${workflow}/runs?per_page=10`);
  if (!runsResponse.ok) {
    throw new Error(`Could not read overnight runs (${runsResponse.status}).`);
  }
  const runs = await runsResponse.json();
  const active = (runs.workflow_runs ?? []).find((run) => ["queued", "in_progress", "pending", "waiting", "requested"].includes(run.status));
  if (active) {
    return `Overnight is already ${active.status}; not starting a second job.`;
  }

  const started = await api(`/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ref })
  });
  if (started.status !== 204) {
    throw new Error(`GitHub did not start overnight (${started.status}).`);
  }
  return `Started overnight on ${repo}@${ref}.`;
}

const ranDirectly = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (ranDirectly) {
  try {
    console.log(await startOvernight());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
