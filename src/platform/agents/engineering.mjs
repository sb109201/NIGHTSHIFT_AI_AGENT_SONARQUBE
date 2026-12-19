// Engineering agent: GitHub issues, pull requests and CI runs (read-only), plus the Night Shift crew's own SonarQube
// results, which are always real. It drafts a pull request description for review; it never pushes a branch or opens a PR.
import { crewState } from "../adapters.mjs";
import { makeFinding } from "../finding.mjs";
import { ageDays } from "../finance-utils.mjs";

const isCritical = (issue) => issue.labels.some((l) => ["critical", "blocker", "p0"].includes(l.toLowerCase()));

function criticalIssues(issues, ctx) {
  return issues.filter(isCritical).map((i) => {
    const approvalId = ctx.draft({
      kind: "open_pull_request",
      summary: `Open a draft pull request for #${i.number}: ${i.title}`,
      detail: { issue: i.number, title: `Fix: ${i.title} (#${i.number})`, body: `Draft only. No code has been written. Investigate #${i.number}, reproduce, fix, add a regression test, then request review.` }
    });
    return {
      key: `issue:${i.number}`, importance: "high", tags: ["bug", "export"], class: "drafted", approvalId,
      title: `Critical issue #${i.number}: ${i.title}`,
      description: `Open for ${ageDays(i.createdAt, ctx.now)} days with labels ${i.labels.join(", ")}.`,
      why: "Open issues carrying a critical, blocker or p0 label are listed first.",
      nextAction: `A draft pull request is described as ${approvalId}. No branch or PR is created until you approve it, and no code has been written yet.`,
      evidence: [{ ref: `issue:${i.number}`, detail: `${i.title} [${i.labels.join(", ")}]` }]
    };
  });
}

function failedCi(runs, ctx) {
  const latest = runs.find((r) => r.conclusion);
  if (!latest || latest.conclusion === "success") return [];
  return [{
    key: `ci:${latest.id}`, importance: latest.branch === "main" ? "high" : "medium", tags: ["ci", "export"],
    title: `CI failed on ${latest.branch}: ${latest.workflow}`,
    description: `The latest run ${latest.conclusion}. ${latest.detail || "No failure detail was provided by the integration."}`,
    why: "The most recent completed CI run is not green.",
    nextAction: "Open the failed run, read the failing step, and fix or revert the change that broke it.",
    evidence: [{ ref: `ci:${latest.id}`, detail: `${latest.workflow} on ${latest.branch}: ${latest.conclusion}` }]
  }];
}

function stalePulls(pulls, ctx) {
  return pulls.filter((p) => ageDays(p.createdAt, ctx.now) >= 7).map((p) => ({
    key: `pr:${p.number}`, importance: "low", tags: ["pull-request"],
    title: `PR #${p.number} has been open ${ageDays(p.createdAt, ctx.now)} days: ${p.title}`,
    description: "Old open pull requests tend to go stale and conflict.",
    why: "Open pull requests older than 7 days are listed.",
    nextAction: "Review, merge or close it.",
    evidence: [{ ref: `pr:${p.number}`, detail: p.title }]
  }));
}

function crewFindings(ctx) {
  const crew = crewState();
  if (!crew?.failed.length) return [];
  return [{
    key: `crew:${crew.shiftId}`, importance: "medium", tags: ["sonarqube"], source: "local:night-shift-crew", demo: false,
    title: `${crew.failed.length} of ${crew.total} SonarQube fixes failed in shift ${crew.shiftId}`,
    description: crew.failed.map((f) => `${f.rule} at ${f.file}:${f.line}: ${f.note}`).join("; "),
    why: "Read from state/fixes.json written by the Night Shift crew; a fix only counts when the file changed and the quality gate is OK.",
    nextAction: "Open reports/morning-dashboard.html for the per-issue notes.",
    evidence: crew.failed.map((f) => ({ ref: f.key, detail: `${f.rule} ${f.file}:${f.line} ${f.status}` }))
  }];
}

export const engineering = {
  name: "engineering",
  async run(ctx) {
    const repo = ctx.adapter("github");
    const [issues, pulls, runs] = await Promise.all([repo.openIssues(), repo.pullRequests(), repo.ciRuns()]);
    const github = [...criticalIssues(issues, ctx), ...failedCi(runs, ctx), ...stalePulls(pulls, ctx)];
    const findings = [
      ...github.map(({ key, ...fields }) => makeFinding("engineering", key, { source: repo.label, demo: repo.demo, ...fields }, ctx)),
      ...crewFindings(ctx).map(({ key, ...fields }) => makeFinding("engineering", key, fields, ctx))
    ];
    return { findings, data: { issues: issues.length, pulls: pulls.length, ciRuns: runs.length }, note: `${issues.length} issues, ${pulls.length} PRs, ${runs.length} CI runs read (${repo.label})` };
  }
};
