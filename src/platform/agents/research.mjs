// Continuous Research agent. Keeps one persistent thread per tracked ticker, reports only developments it has not seen
// before, and connects new ones to earlier ones. It reports what was published, never a prediction or advice.
import { makeFinding } from "../finding.mjs";
import { addEntry } from "../threads.mjs";

const DAY = 86_400_000;
const recent = (thread, now) => thread.entries.filter((e) => now.getTime() - new Date(e.publishedAt).getTime() <= 7 * DAY);

function newsFinding(item, result, quote, source, ctx) {
  const linked = result.connected.length ? ` It follows ${result.connected.length} earlier ${item.sentiment} development(s) in this thread.` : "";
  return makeFinding("research", `news:${item.id}`, {
    ...source, importance: "low", tags: [item.ticker.toLowerCase()],
    title: `${item.ticker}: ${item.headline}`,
    description: `Published ${item.publishedAt.slice(0, 10)}, reported as ${item.sentiment}.${linked}${quote ? ` The latest quote change is ${quote.changePct}%.` : ""}`,
    why: `${item.ticker} is tracked in your research threads; this item was not in the thread before this run.`,
    nextAction: "Read the source before drawing conclusions; this is information, not investment advice.",
    evidence: [{ ref: item.id, detail: item.headline }, ...result.connected.map((id) => ({ ref: id, detail: "earlier development in the same thread" }))]
  }, ctx);
}

function clusterFinding(ticker, thread, quote, source, ctx) {
  const entries = recent(thread, ctx.now).filter((e) => e.sentiment === "negative" || e.sentiment === "positive");
  const bySentiment = Object.groupBy(entries, (e) => e.sentiment);
  const [sentiment, group] = Object.entries(bySentiment).sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  if (!group || group.length < 2) return [];
  const move = quote && Math.abs(quote.changePct) >= 3 ? ` The latest quote moved ${quote.changePct}%.` : "";
  return [makeFinding("research", `cluster:${ticker}:${sentiment}:${group.length}`, {
    ...source, importance: "high", tags: [ticker.toLowerCase(), "cluster"],
    title: `${ticker}: ${group.length} ${sentiment} developments in 7 days`,
    description: `Several separate reports on ${ticker} point the same way: ${group.map((e) => e.summary).join("; ")}.${move} Reports can be wrong, and this says nothing about what happens next.`,
    why: `Two or more same-sentiment developments in one thread within 7 days are grouped, because together they may matter more than any one.`,
    nextAction: `Review the ${group.length} sources. If ${ticker} is a large part of your holdings, decide for yourself whether to act.`,
    evidence: group.map((e) => ({ ref: e.id, detail: e.summary }))
  }, ctx)];
}

export const research = {
  name: "research",
  async run(ctx) {
    const market = ctx.adapter("market");
    const holdings = ctx.can("read:finance") ? await ctx.adapter("finance").holdings() : [];
    const tickers = [...new Set([...(ctx.params.tickers ?? []), ...holdings.map((h) => h.ticker)])];
    if (!tickers.length) return { findings: [], note: "no tickers to track" };
    const [quotes, news] = await Promise.all([market.quotes(tickers), market.news(tickers)]);
    const source = { source: market.label, demo: market.demo };
    const findings = [];
    for (const ticker of tickers) {
      const quote = quotes.find((q) => q.ticker === ticker);
      let added = 0;
      let thread;
      for (const item of news.filter((n) => n.ticker === ticker)) {
        const result = addEntry(`thread-${ticker}`, `${ticker} developments`, { id: item.id, at: ctx.now.toISOString(), publishedAt: item.publishedAt, sentiment: item.sentiment, summary: item.headline });
        thread = result.thread;
        if (!result.added) continue;
        added += 1;
        findings.push(newsFinding(item, result, quote, source, ctx));
      }
      if (added && thread) findings.push(...clusterFinding(ticker, thread, quote, source, ctx));
    }
    return { findings, note: `${tickers.length} tickers tracked, ${findings.length} new item(s)` };
  }
};
