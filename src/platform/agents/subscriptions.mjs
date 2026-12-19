// Subscription and Savings agent. Uses the finance agent's recurring-charge data (a real task dependency), then looks for
// duplicate services, unused subscriptions, expiring trials and a budget overrun. It drafts cancellations; it never cancels.
import { makeFinding } from "../finding.mjs";
import { usd } from "../finance-utils.mjs";

const GROUPS = { "video streaming": ["netflix", "disney plus", "hulu"] };
const UNUSED_AFTER_DAYS = 60;
const groupOf = (merchant) => Object.entries(GROUPS).find(([, names]) => names.includes(merchant.toLowerCase()))?.[0];

function cancellationDraft(ctx, merchant, amount, reason) {
  return ctx.draft({
    kind: "cancel_subscription",
    summary: `Cancel ${merchant} (${usd(amount)}/month)`,
    detail: { merchant, message: `Hello, please cancel my ${merchant} subscription effective at the end of the current billing period. Reason: ${reason}. Please confirm by reply.` }
  });
}

function duplicates(subs) {
  const found = {};
  for (const s of subs) if (groupOf(s.merchant)) (found[groupOf(s.merchant)] ??= []).push(s);
  return Object.entries(found).filter(([, list]) => list.length >= 2).map(([group, list]) => {
    const total = list.reduce((sum, s) => sum + s.amount, 0);
    return {
      key: `duplicate:${group}`, importance: "medium", tags: ["savings", "subscriptions"],
      title: `${list.length} ${group} subscriptions cost ${usd(Math.round(total * 100) / 100)} a month`,
      description: `${list.map((s) => `${s.merchant} ${usd(s.amount)}`).join(", ")} all provide ${group}. Keeping one would save up to ${usd(Math.round((total - Math.min(...list.map((s) => s.amount))) * 100) / 100)} a month.`,
      why: "Recurring charges from services in the same group are listed together.",
      nextAction: "Decide which one you actually use; the unused ones may be flagged separately for cancellation.",
      evidence: list.map((s) => ({ ref: s.txnIds.at(-1), detail: `${s.merchant} ${usd(s.amount)} charged ${s.count} times` }))
    };
  });
}

function unused(subs, usage, ctx) {
  return subs.flatMap((s) => {
    const use = usage.find((u) => u.merchant === s.merchant);
    if (!use || use.lastUsedDaysAgo < UNUSED_AFTER_DAYS) return [];
    const approvalId = cancellationDraft(ctx, s.merchant, s.amount, `not used for ${use.lastUsedDaysAgo} days`);
    return [{
      key: `unused:${s.merchant}`, importance: "medium", tags: ["savings", "subscriptions"], class: "drafted", approvalId,
      title: `${s.merchant} (${usd(s.amount)}/month) shows no use for ${use.lastUsedDaysAgo} days`,
      description: `That is ${usd(Math.round(s.amount * 12 * 100) / 100)} a year. Usage comes from the connected usage data and may be incomplete.`,
      why: `Charged every month, but the last recorded use is more than ${UNUSED_AFTER_DAYS} days ago.`,
      nextAction: `A cancellation request is drafted as ${approvalId}. Nothing is sent to ${s.merchant} until you approve it.`,
      evidence: [{ ref: s.txnIds.at(-1), detail: `${s.merchant} ${usd(s.amount)} per month` }, { ref: `usage:${s.merchant}`, detail: `last used ${use.lastUsedDaysAgo} days ago` }]
    }];
  });
}

function trials(list, ctx) {
  return list.filter((t) => t.endsInDays <= 7).map((t) => {
    const approvalId = cancellationDraft(ctx, t.merchant, t.priceAfter, "free trial not wanted");
    return {
      key: `trial:${t.merchant}`, importance: "high", tags: ["subscriptions"], class: "drafted", approvalId,
      title: `${t.merchant} free trial ends in ${t.endsInDays} days, then ${usd(t.priceAfter)}/month`,
      description: "Trials usually convert to a paid plan without a reminder.",
      why: "Trials ending within 7 days are flagged.",
      nextAction: `Keep it or cancel before it ends. A cancellation request is drafted as ${approvalId} and is not sent without your approval.`,
      evidence: [{ ref: `trial:${t.merchant}`, detail: `ends in ${t.endsInDays} days, ${usd(t.priceAfter)}/month after` }]
    };
  });
}

function budget(subs, limit) {
  const total = Math.round(subs.reduce((sum, s) => sum + s.amount, 0) * 100) / 100;
  if (!limit || total <= limit) return [];
  return [{
    key: "budget", importance: "medium", tags: ["savings", "subscriptions"],
    title: `Subscriptions cost ${usd(total)} a month against a ${usd(limit)} budget`,
    description: `${subs.length} recurring subscriptions add up to ${usd(total)}; the budget is ${usd(limit)}.`,
    why: "Sum of detected subscription charges compared with the budget in the workflow.",
    nextAction: "Cut subscriptions or raise the budget.",
    evidence: subs.map((s) => ({ ref: s.txnIds.at(-1), detail: `${s.merchant} ${usd(s.amount)}` }))
  }];
}

export const subscriptions = {
  name: "subscriptions",
  async run(ctx) {
    const shared = ctx.results.finance?.data?.recurring;
    if (!shared) throw new Error("finance results are missing; this agent depends on the finance task");
    const bank = ctx.adapter("finance");
    const [usage, trialList] = await Promise.all([bank.usage(), bank.trials()]);
    const subs = shared.filter((r) => r.category === "subscriptions");
    const rules = [...duplicates(subs), ...unused(subs, usage, ctx), ...trials(trialList, ctx), ...budget(subs, ctx.params.subscriptionBudget ?? 100)];
    const findings = rules.map(({ key, ...fields }) => makeFinding("subscriptions", key, { source: bank.label, demo: bank.demo, ...fields }, ctx));
    return { findings, note: `${subs.length} subscriptions found in the finance task's recurring charges` };
  }
};
