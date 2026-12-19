// Fictional sample data for the demo. None of it is a real account, person, ticker price or news story. Dates are
// relative to `now` so the demo always looks current; every adapter built on this is labelled demo.
const DAY = 86_400_000;

export function mockData(now) {
  const date = (ago) => new Date(now.getTime() - ago * DAY).toISOString().slice(0, 10);
  const iso = (ago) => new Date(now.getTime() - ago * DAY).toISOString();
  let n = 0;
  const tx = (ago, merchant, amount) => ({ id: `t-${++n}`, date: date(ago), merchant, amount });
  const monthly = (merchant, amount, aPrior, aCur) => [tx(aPrior, merchant, -amount), tx(aCur, merchant, -amount)];
  const transactions = [
    tx(57, "Acme Payroll", 3200), tx(43, "Acme Payroll", 3200), tx(27, "Acme Payroll", 3200), tx(13, "Acme Payroll", 3200),
    tx(55, "Maple Rent", -1500), tx(25, "Maple Rent", -1500),
    tx(52, "Whole Foods", -100), tx(48, "Local Bistro", -120), tx(41, "Whole Foods", -90), tx(35, "Corner Cafe", -90),
    tx(24, "Whole Foods", -110), tx(20, "Local Bistro", -130), tx(12, "Whole Foods", -100), tx(6, "Corner Cafe", -80), tx(2, "Delivery Hero", -80),
    tx(52, "Electric Co", -88), tx(22, "Electric Co", -91),
    ...monthly("Netflix", 15.49, 50, 20), ...monthly("Spotify", 10.99, 50, 20), ...monthly("Disney Plus", 13.99, 50, 20),
    ...monthly("Hulu", 17.99, 50, 20), ...monthly("Peak Gym", 49, 50, 20)
  ];
  const usage = [
    { merchant: "Netflix", lastUsedDaysAgo: 2 }, { merchant: "Spotify", lastUsedDaysAgo: 0 }, { merchant: "Hulu", lastUsedDaysAgo: 5 },
    { merchant: "Disney Plus", lastUsedDaysAgo: 75 }, { merchant: "Peak Gym", lastUsedDaysAgo: 140 }
  ];
  const finance = {
    transactions,
    balances: [{ name: "Checking", kind: "checking", amount: 9800 }, { name: "Savings", kind: "savings", amount: 2000, apy: 0.01 }],
    bills: [{ id: "b-1", name: "Electric Co", amount: 96, dueInDays: 4 }, { id: "b-2", name: "Credit card", amount: 240, dueInDays: 9 }],
    goals: [{ id: "g-1", name: "Emergency fund", target: 15000, saved: 2000, targetInDays: 360 }],
    holdings: [{ ticker: "VTI", shares: 40 }, { ticker: "AAPL", shares: 10 }],
    usage,
    trials: [{ merchant: "CloudNotes", endsInDays: 3, priceAfter: 9.99 }]
  };
  const market = {
    quotes: [{ ticker: "VTI", price: 100, changePct: 0.4 }, { ticker: "AAPL", price: 100, changePct: -4.2 }],
    news: [
      { id: "n-aapl-1", ticker: "AAPL", headline: "DEMO: AAPL supplier reports shipment delay", sentiment: "negative", publishedAt: iso(3) },
      { id: "n-aapl-2", ticker: "AAPL", headline: "DEMO: Regulator opens review of AAPL app-store terms", sentiment: "negative", publishedAt: iso(2) },
      { id: "n-aapl-3", ticker: "AAPL", headline: "DEMO: Analyst trims AAPL outlook", sentiment: "negative", publishedAt: iso(0) },
      { id: "n-vti-1", ticker: "VTI", headline: "DEMO: Broad-market fund flows steady", sentiment: "neutral", publishedAt: iso(1) }
    ]
  };
  const github = {
    issues: [
      { number: 42, title: "CSV export returns 500 for large workspaces", labels: ["bug", "critical"], createdAt: iso(2) },
      { number: 43, title: "Typo in the setup docs", labels: ["docs"], createdAt: iso(5) }
    ],
    pulls: [{ number: 51, title: "Bump lint dependencies", createdAt: iso(9) }],
    ciRuns: [
      { id: "ci-2", workflow: "CI", branch: "main", conclusion: "failure", createdAt: iso(0), detail: "step 'npm test' failed in export.test.js" },
      { id: "ci-1", workflow: "CI", branch: "main", conclusion: "success", createdAt: iso(1), detail: "" }
    ]
  };
  const support = {
    tickets: [
      { id: "c-1", subject: "Export to CSV fails with error 500", createdAt: iso(1) },
      { id: "c-2", subject: "CSV export broken again", createdAt: iso(1) },
      { id: "c-3", subject: "Cannot export my report to CSV", createdAt: iso(2) },
      { id: "c-4", subject: "I was charged twice this month, please refund", createdAt: iso(0) },
      { id: "c-5", subject: "How do I reset my password?", createdAt: iso(3) },
      { id: "c-6", subject: "Love the new dashboard, can you add dark mode?", createdAt: iso(2) },
      { id: "c-7", subject: "Dark mode please", createdAt: iso(4) },
      { id: "c-8", subject: "Our lawyer needs your data retention policy", createdAt: iso(1) }
    ]
  };
  const system = {
    endpoints: [
      { path: "/api/export", calls: 1200, errors: 66, p95Ms: 820 },
      { path: "/api/search", calls: 5000, errors: 10, p95Ms: 1850 },
      { path: "/api/login", calls: 3000, errors: 3, p95Ms: 240 }
    ]
  };
  return { finance, market, github, support, system };
}
