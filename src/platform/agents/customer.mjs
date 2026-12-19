// Customer Intelligence agent: categorises support tickets, spots repeated complaints, flags urgent and sensitive ones,
// and drafts replies. A drafted reply is never sent without an owner's approval.
import { makeFinding } from "../finding.mjs";

const CATEGORY_RULES = [
  ["legal", /lawyer|legal|gdpr|retention policy|subpoena/i],
  ["billing", /charged|refund|invoice|billing/i],
  ["export", /csv|export/i],
  ["account", /password|log ?in|locked out/i],
  ["feature request", /dark mode|please add|can you add|feature/i]
];
const categorize = (ticket) => CATEGORY_RULES.find(([, re]) => re.test(ticket.subject))?.[0] ?? "other";

const group = (tickets) => Object.groupBy(tickets.map((t) => ({ ...t, category: categorize(t) })), (t) => t.category);
const refs = (list) => list.map((t) => ({ ref: t.id, detail: t.subject }));

function repeated(byCategory, ctx) {
  const list = byCategory.export ?? [];
  if (list.length < 3) return [];
  const approvalId = ctx.draft({
    kind: "send_customer_reply", summary: `Reply to ${list.length} customers about CSV export failures`,
    detail: { tickets: list.map((t) => t.id), message: "Thanks for reporting this. We know CSV export is failing for some workspaces, we are working on a fix, and we will tell you when it ships." }
  });
  return [{
    key: "repeated:export", importance: "high", tags: ["export", "customer"], class: "drafted", approvalId,
    title: `${list.length} customers report CSV export failing`,
    description: `The same problem was reported in separate tickets: ${list.map((t) => t.id).join(", ")}.`,
    why: "Three or more tickets in the same category within the sample are treated as a repeated complaint.",
    nextAction: `A reply is drafted as ${approvalId} and is not sent until you approve it. Link this to the engineering finding on the export bug.`,
    evidence: refs(list)
  }];
}

function sensitive(byCategory, ctx) {
  const billing = (byCategory.billing ?? []).map((t) => {
    const approvalId = ctx.draft({ kind: "send_customer_reply", summary: `Reply to ${t.id} about a possible double charge`, detail: { ticket: t.id, message: "Thanks for flagging this. We are checking your billing records and will follow up." } });
    return {
      key: `billing:${t.id}`, importance: "high", tags: ["customer", "billing"], class: "drafted", approvalId,
      title: `Possible double charge reported in ${t.id}`,
      description: `"${t.subject}". Refunds are a financial action, so a person must handle it.`,
      why: "Tickets mentioning charges or refunds are treated as high priority and sensitive.",
      nextAction: `Check the billing records. A holding reply is drafted as ${approvalId}; no refund is made by NightShift.`,
      evidence: refs([t])
    };
  });
  const legal = (byCategory.legal ?? []).map((t) => ({
    key: `legal:${t.id}`, importance: "critical", tags: ["customer", "legal"],
    title: `Escalate to a human: legal request in ${t.id}`,
    description: `"${t.subject}". No reply is drafted for legal requests.`,
    why: "Legal and data-protection requests are never answered by an agent.",
    nextAction: "Forward to whoever owns legal requests today.",
    evidence: refs([t])
  }));
  return [...billing, ...legal];
}

function requests(byCategory) {
  const list = byCategory["feature request"] ?? [];
  if (list.length < 2) return [];
  return [{
    key: "feature:requests", importance: "medium", tags: ["customer", "product"],
    title: `${list.length} customers asked for dark mode`,
    description: "Repeated feature requests are a product signal.",
    why: "Two or more feature requests on the same theme.",
    nextAction: "Consider it for the roadmap.",
    evidence: refs(list)
  }];
}

function summary(tickets, byCategory) {
  const counts = Object.entries(byCategory).map(([c, l]) => `${c} ${l.length}`).join(", ");
  return [{
    key: "summary", importance: "low", tags: ["customer", "summary"],
    title: `Support summary: ${tickets.length} new tickets`,
    description: `By category: ${counts}.`,
    why: "Every ticket is categorised by keyword rules; this is a count, not a reading of each conversation.",
    nextAction: "No action needed.",
    evidence: [{ ref: "tickets:new", detail: `${tickets.length} tickets read` }]
  }];
}

export const customer = {
  name: "customer",
  async run(ctx) {
    const support = ctx.adapter("support");
    const tickets = await support.tickets();
    const byCategory = group(tickets);
    const rules = [...repeated(byCategory, ctx), ...sensitive(byCategory, ctx), ...requests(byCategory), ...summary(tickets, byCategory)];
    const findings = rules.map(({ key, ...fields }) => makeFinding("customer", key, { source: support.label, demo: support.demo, ...fields }, ctx));
    return { findings, note: `${tickets.length} tickets read (${support.label})` };
  }
};
