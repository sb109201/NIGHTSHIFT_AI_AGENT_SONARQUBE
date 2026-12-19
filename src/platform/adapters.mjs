// Integration adapters. Each domain has a mock (always available, labelled demo) and optionally a real adapter that is
// used only when its environment variables are set. Add a provider by calling registerAdapter; agents never change.
import { FILES } from "../config.mjs";
import { readJson } from "../store.mjs";
import { TransientError } from "./errors.mjs";
import { mockData } from "./mock-data.mjs";

const REAL = new Map();

/** `create()` returns the adapter object; it is used only when every variable in `env` is set. */
export const registerAdapter = (domain, env, create) => REAL.set(domain, { env, create });

function mockAdapter(domain, now) {
  const data = mockData(now)[domain];
  const wrap = (value) => async () => structuredClone(value);
  const methods = {
    finance: { transactions: wrap(data.transactions), balances: wrap(data.balances), bills: wrap(data.bills), goals: wrap(data.goals), holdings: wrap(data.holdings), usage: wrap(data.usage), trials: wrap(data.trials) },
    market: { quotes: async (tickers) => data.quotes.filter((q) => tickers.includes(q.ticker)), news: async (tickers) => data.news.filter((x) => tickers.includes(x.ticker)) },
    github: { openIssues: wrap(data.issues), pullRequests: wrap(data.pulls), ciRuns: wrap(data.ciRuns) },
    support: { tickets: wrap(data.tickets) },
    system: { endpoints: wrap(data.endpoints) }
  };
  return { ...methods[domain], demo: true, label: `demo:${domain}` };
}

export function resolveAdapter(domain, now = new Date()) {
  const real = REAL.get(domain);
  if (real?.env.every((name) => process.env[name])) return { ...real.create(), demo: false, label: `live:${domain}` };
  return mockAdapter(domain, now);
}

// --- GitHub (read-only REST). Real only when GITHUB_TOKEN and GITHUB_REPO are set; GITHUB_API_URL is for tests. ---
function githubAdapter() {
  const base = process.env.GITHUB_API_URL || "https://api.github.com";
  const get = async (path) => {
    const response = await fetch(`${base}/repos/${process.env.GITHUB_REPO}/${path}`, {
      headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN}`, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(10_000)
    });
    if (response.status >= 500) throw new TransientError(`GitHub answered HTTP ${response.status}`);
    if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}`);
    return response.json();
  };
  return {
    openIssues: async () => (await get("issues?state=open&per_page=30")).filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: i.title, labels: i.labels.map((l) => l.name), createdAt: i.created_at, url: i.html_url })),
    pullRequests: async () => (await get("pulls?state=open&per_page=30")).map((p) => ({ number: p.number, title: p.title, createdAt: p.created_at, url: p.html_url })),
    ciRuns: async () => (await get("actions/runs?per_page=10")).workflow_runs.map((r) => ({ id: r.id, workflow: r.name, branch: r.head_branch, conclusion: r.conclusion, createdAt: r.created_at, detail: "", url: r.html_url }))
  };
}
registerAdapter("github", ["GITHUB_TOKEN", "GITHUB_REPO"], githubAdapter);

/** The Night Shift crew's own SonarQube work: always real, read from state/. Returns undefined when no shift has run. */
export function crewState() {
  const fixes = Object.values(readJson(FILES.fixes, {}));
  if (!fixes.length) return undefined;
  const shift = readJson(FILES.shift, {});
  return { shiftId: shift.runId ?? "unknown", live: shift.live, failed: fixes.filter((f) => f.status === "failed"), pending: fixes.filter((f) => f.status === "edited_pending_gate"), total: fixes.length };
}

/** Process resource use on this machine: real, and the only resource data this repo can see without an integration. */
export function localResources() {
  return { rssMb: Math.round(process.memoryUsage().rss / 1_048_576), uptimeSec: Math.round(process.uptime()), node: process.version };
}

export const INTEGRATIONS = [
  { name: "GitHub", status: () => (process.env.GITHUB_TOKEN && process.env.GITHUB_REPO ? "live (read-only)" : "demo data"), env: "GITHUB_TOKEN, GITHUB_REPO" },
  { name: "Slack", status: () => (process.env.SLACK_WEBHOOK_URL ? "configured (webhook)" : "not configured"), env: "SLACK_WEBHOOK_URL" },
  { name: "Email notifications (Resend)", status: () => (process.env.RESEND_API_KEY && process.env.DIGEST_EMAIL_TO && process.env.DIGEST_EMAIL_FROM ? "configured" : "not configured"), env: "RESEND_API_KEY, DIGEST_EMAIL_TO, DIGEST_EMAIL_FROM" },
  { name: "SonarQube Cloud", status: () => (process.env.SONAR_TOKEN ? "configured (token set)" : "not configured; local demo list"), env: "SONAR_TOKEN" },
  { name: "Gmail", status: () => "design only: not built", env: "none yet" },
  { name: "Financial data provider (bank)", status: () => "demo data; adapter slot ready (registerAdapter)", env: "FINANCE_API_KEY (reserved)" },
  { name: "Market data provider", status: () => "demo data; adapter slot ready (registerAdapter)", env: "MARKET_API_KEY (reserved)" },
  { name: "PostgreSQL", status: () => "design only: state is JSON files under state/platform", env: "DATABASE_URL (reserved)" },
  { name: "Redis", status: () => "design only: no queue; one process runs the tasks", env: "REDIS_URL (reserved)" },
  { name: "Flip MCP (https://fliptexts.com/developers)", status: () => "future, not connected, not affiliated; needs a user's own Flip login", env: "FLIP_MCP_TOKEN (reserved)" }
];
