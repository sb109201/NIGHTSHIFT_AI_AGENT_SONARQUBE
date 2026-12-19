// Financial Intelligence agent: spending changes, bills, idle cash, savings goals and a weekly summary.
// Read-only. It may draft a transfer, which stays pending until an owner approves it.
import { makeFinding } from "../finding.mjs";
import { categoryChanges, merchantShifts, recurring, totalSpend, totalsByCategory, usd } from "../finance-utils.mjs";

function spendingChanges(txns, ctx) {
  return categoryChanges(txns, ctx.now).map((c) => {
    const shifts = merchantShifts(c).map((m) => `${m.name} +${usd(m.delta)}${m.isNew ? " (new merchant)" : ""}`).join(", ");
    const pct = Math.round(c.pct * 100);
    return {
      key: `category:${c.category}`, importance: "medium", tags: ["spending"],
      title: `You spent ${pct}% more on ${c.category} in the last 30 days`,
      description: `${c.category} was ${usd(c.cur.total)} over the last 30 days against ${usd(c.prior.total)} in the 30 days before. Biggest changes: ${shifts || "spread across merchants"}.`,
      why: `Compared the last 30 days of transactions with the previous 30; flagged because the rise is at least 20% and $50.`,
      nextAction: `Review the ${c.category} charges listed in the evidence and decide whether the change is intended.`,
      evidence: [{ ref: "transactions:last-60-days", detail: `${c.category}: ${usd(c.prior.total)} before, ${usd(c.cur.total)} now` }]
    };
  });
}

function billsDue(bills, balances) {
  const checking = balances.find((b) => b.kind === "checking")?.amount ?? 0;
  return bills.filter((b) => b.dueInDays <= 7).map((b) => ({
    key: `bill:${b.id}`, importance: checking < b.amount ? "high" : "medium", tags: ["bills"],
    title: `${b.name} bill of ${usd(b.amount)} is due in ${b.dueInDays} days`,
    description: `Checking holds ${usd(checking)}, ${checking >= b.amount ? "enough to cover it" : "not enough to cover it"}.`,
    why: "Bills due within 7 days are listed; the check compares the amount with the checking balance.",
    nextAction: "Pay it from your bank before the due date; NightShift does not pay bills.",
    evidence: [{ ref: `bill:${b.id}`, detail: `${b.name} ${usd(b.amount)} due in ${b.dueInDays} days` }, { ref: "balance:checking", detail: `checking ${usd(checking)}` }]
  }));
}

function idleCash(txns, balances, ctx) {
  const checking = balances.find((b) => b.kind === "checking");
  const outflow = (totalSpend(totalsByCategory(txns, ctx.now, 0, 30)) + totalSpend(totalsByCategory(txns, ctx.now, 30, 60))) / 2;
  const idle = Math.floor((checking.amount - 2 * outflow) / 100) * 100;
  if (idle < 500) return [];
  const approvalId = ctx.draft({ kind: "transfer", summary: `Move ${usd(idle)} from Checking to Savings`, detail: { from: "Checking", to: "Savings", amount: idle } });
  return [{
    key: "idle-cash", importance: "medium", tags: ["savings"], class: "drafted", approvalId,
    title: `About ${usd(idle)} looks idle in checking`,
    description: `Checking holds ${usd(checking.amount)}. Average monthly spending is ${usd(Math.round(outflow))}, so two months of spending (${usd(Math.round(2 * outflow))}) is kept as a buffer and the rest is idle. Savings earns 0.01%.`,
    why: "Idle cash = checking balance minus two months of average spending, rounded down to $100; shown only when it is at least $500.",
    nextAction: `A transfer of ${usd(idle)} to Savings is drafted as ${approvalId}. Nothing moves until you approve it.`,
    evidence: [{ ref: "balance:checking", detail: `checking ${usd(checking.amount)}` }, { ref: "transactions:last-60-days", detail: `average monthly spending ${usd(Math.round(outflow))}` }]
  }];
}

function savingsGoals(goals) {
  return goals.map((g) => {
    const months = Math.max(1, Math.round(g.targetInDays / 30));
    const gap = g.target - g.saved;
    return {
      key: `goal:${g.id}`, importance: "low", tags: ["savings"],
      title: `${g.name}: ${usd(gap)} to go`,
      description: `${usd(g.saved)} of ${usd(g.target)} saved. About ${usd(Math.ceil(gap / months))} a month for ${months} months reaches the target.`,
      why: "Remaining amount divided by the months left to the target date.",
      nextAction: "Decide whether the monthly amount is realistic; idle cash may cover part of the gap.",
      evidence: [{ ref: `goal:${g.id}`, detail: `${usd(g.saved)} saved, target ${usd(g.target)}` }]
    };
  });
}

function weeklySummary(txns, ctx) {
  const week = totalsByCategory(txns, ctx.now, 0, 7);
  const before = totalsByCategory(txns, ctx.now, 7, 14);
  const top = Object.entries(week).sort((a, b) => b[1].total - a[1].total)[0];
  return [{
    key: "weekly", importance: "low", tags: ["summary"],
    title: "Weekly financial summary",
    description: `Spending was ${usd(totalSpend(week))} in the last 7 days and ${usd(totalSpend(before))} in the 7 days before${top ? `; the largest category was ${top[0]} at ${usd(top[1].total)}` : ""}.`,
    why: "Totals of spending transactions for the last two 7-day windows.",
    nextAction: "No action needed unless the change surprises you.",
    evidence: [{ ref: "transactions:last-14-days", detail: `${usd(totalSpend(week))} vs ${usd(totalSpend(before))}` }]
  }];
}

export const finance = {
  name: "finance",
  async run(ctx) {
    const bank = ctx.adapter("finance");
    const [txns, balances, bills, goals] = await Promise.all([bank.transactions(), bank.balances(), bank.bills(), bank.goals()]);
    const rules = [...spendingChanges(txns, ctx), ...billsDue(bills, balances), ...idleCash(txns, balances, ctx), ...savingsGoals(goals), ...weeklySummary(txns, ctx)];
    const findings = rules.map(({ key, ...fields }) => makeFinding("finance", key, { source: bank.label, demo: bank.demo, ...fields }, ctx));
    return { findings, data: { recurring: recurring(txns, ctx.now) }, note: `${txns.length} transactions read (${bank.label})` };
  }
};
