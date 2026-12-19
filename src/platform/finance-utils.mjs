// Plain functions over a transaction list: categories, windows, recurring charges. No I/O, so they are easy to test.
const DAY = 86_400_000;
const CATEGORY_WORDS = [
  ["housing", ["rent"]],
  ["food", ["whole foods", "bistro", "cafe", "delivery hero", "grocer", "restaurant"]],
  ["utilities", ["electric", "water co", "internet"]],
  ["subscriptions", ["netflix", "spotify", "disney", "hulu", "gym", "cloudnotes"]]
];

export const usd = (n) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const ageDays = (iso, now) => Math.floor((now.getTime() - new Date(iso).getTime()) / DAY);

export function categorize(txn) {
  if (txn.amount > 0) return "income";
  const merchant = txn.merchant.toLowerCase();
  return CATEGORY_WORDS.find(([, words]) => words.some((w) => merchant.includes(w)))?.[0] ?? "other";
}

/** Spending (not income) with an age in [from, to) days, grouped by category and merchant. */
export function totalsByCategory(txns, now, from, to) {
  const out = {};
  for (const t of txns) {
    const age = ageDays(t.date, now);
    if (t.amount >= 0 || age < from || age >= to) continue;
    const entry = (out[categorize(t)] ??= { total: 0, merchants: {} });
    entry.total += -t.amount;
    entry.merchants[t.merchant] = (entry.merchants[t.merchant] ?? 0) + -t.amount;
  }
  return out;
}

export const totalSpend = (totals) => Object.values(totals).reduce((sum, c) => sum + c.total, 0);

/** Categories that grew by at least 20% and $50 compared with the previous 30 days. */
export function categoryChanges(txns, now) {
  const cur = totalsByCategory(txns, now, 0, 30);
  const prior = totalsByCategory(txns, now, 30, 60);
  return Object.keys(cur)
    .filter((c) => prior[c]?.total > 0)
    .map((c) => ({ category: c, cur: cur[c], prior: prior[c], delta: cur[c].total - prior[c].total, pct: (cur[c].total - prior[c].total) / prior[c].total }))
    .filter((c) => c.pct >= 0.2 && c.delta >= 50);
}

export function merchantShifts(change) {
  const names = new Set([...Object.keys(change.cur.merchants), ...Object.keys(change.prior.merchants)]);
  return [...names]
    .map((name) => ({ name, delta: (change.cur.merchants[name] ?? 0) - (change.prior.merchants[name] ?? 0), isNew: !change.prior.merchants[name] }))
    .filter((m) => m.delta > 0)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 2);
}

const roughlyMonthly = (ages) => ages.slice(1).every((age, i) => Math.abs(ages[i] - age) >= 25 && Math.abs(ages[i] - age) <= 35);

/** Merchants charged at about monthly intervals for about the same amount (within 10%). */
export function recurring(txns, now) {
  const byMerchant = {};
  for (const t of txns.filter((x) => x.amount < 0)) (byMerchant[t.merchant] ??= []).push(t);
  return Object.entries(byMerchant)
    .filter(([, list]) => list.length >= 2)
    .map(([merchant, list]) => ({ merchant, list: list.sort((a, b) => ageDays(b.date, now) - ageDays(a.date, now)) }))
    .filter(({ list }) => roughlyMonthly(list.map((t) => ageDays(t.date, now))) && Math.max(...list.map((t) => -t.amount)) <= 1.1 * Math.min(...list.map((t) => -t.amount)))
    .map(({ merchant, list }) => ({ merchant, amount: -list.at(-1).amount, count: list.length, category: categorize(list[0]), txnIds: list.map((t) => t.id) }));
}
