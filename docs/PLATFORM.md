# NightShift platform layer

NightShift is not affiliated with, or integrated with, Flip (fliptexts.com). Its public pages (developers, security) were read for design ideas only: read-only account access by default, and explicit approval before anything that moves money or contacts someone.

This layer sits beside the existing SonarQube crew (`npm start`, `src/index.mjs`). The crew, its state files and its reports are unchanged. The platform code is in `src/platform/` and keeps its state in `state/platform/`.

## What is real and what is demo

| Part | Status |
| --- | --- |
| Orchestrator (parallel tasks, dependencies, priority, timeout, retry, cancel, persisted state, output validation) | Real, tested |
| Six agents and their rules | Real code; they read adapters |
| Finance, market, support and system data | **Demo**: fictional samples, labelled `demo:*` in every finding and report |
| GitHub | Real read-only adapter when `GITHUB_TOKEN` and `GITHUB_REPO` are set; otherwise demo |
| Slack and email delivery | Real (webhook, Resend) when configured; the report says what was sent |
| Workflow builder | Keyword rules, not a language model. It asks when it cannot tell |
| Q&A over results (`ask`) | Keyword retrieval over saved findings, not a language model |
| Storage | JSON files under `state/platform`. PostgreSQL and Redis are design only |
| Gmail, bank and market providers, Flip MCP | Not built. Adapter slots exist (`registerAdapter`) |
| Web UI | A static HTML snapshot (12 anchored sections). Approving, activating and cancelling is done in the CLI |

## Architecture

```mermaid
flowchart TD
  U[User sentence] --> B[Workflow builder<br/>rules, asks for missing input]
  B -->|draft| R[Owner reviews]
  R -->|grant read access + activate| W[(workflows.json)]
  S[Scheduler tick / event] --> W
  W --> P[Plan: tasks, dependencies, priorities]
  P --> O[Orchestrator]
  O -->|parallel| F[finance]
  O --> RS[research]
  O --> EN[engineering]
  O --> CU[customer]
  F -->|recurring charges| SU[subscriptions]
  F & RS & EN & CU & SU --> M[monitoring<br/>runs last, sees task health]
  F & RS & EN & CU & SU & M --> V{Validator}
  V -->|rejected| X[task failed, findings dropped]
  V -->|passed| C[Correlate across agents, rank]
  C --> IR[Morning intelligence report]
  IR --> N[Notify only if something needs attention]
  F -.draft.-> A[(Approval queue)]
  SU -.draft.-> A
  EN -.draft.-> A
  CU -.draft.-> A
  A -->|owner approves| EX[Owner executes: simulated unless a provider is registered]
```

## Agents

| Agent | Reads | May draft | Does |
| --- | --- | --- | --- |
| finance | finance | transfer | spending change vs previous 30 days, bills due, idle cash, savings goal, weekly summary |
| research | market, finance | none | one thread per ticker; only new developments; groups same-sentiment developments; no predictions |
| subscriptions | finance (and the finance task's result) | cancel_subscription | duplicates, unused (60+ days), expiring trials, budget |
| engineering | github | open_pull_request | critical issues, failed CI, stale PRs, the crew's own failed SonarQube fixes |
| customer | support | send_customer_reply | categories, repeated complaints, billing issues, legal escalation with no draft |
| monitoring | system | none | error rate, slow endpoints, failed, skipped, retried or slow agent tasks |

The manager (`orchestrator.mjs`) is not an agent with data access. It validates every finding (evidence present, importance valid, signed by the right agent, no secret, no speculation, no claim that an action was done), retries only retryable errors, skips tasks whose required task failed, and links findings that share a tag across agents.

## Safety model

- Read access to each data domain is off until an owner grants it (`grant <domain>`). It is read-only.
- No agent has an execute capability. Agents produce `suggestion` or `drafted` findings.
- A draft is `pending` until an owner approves it. Only an owner can then execute it, and with no provider registered the result says `simulated`: nothing outside the repository changes.
- Roles: owner (everything), analyst (read, draft), viewer (read).
- Every denial, draft, approval, execution, retry and cancel goes to an append-only audit log (`state/platform/audit.jsonl`), redacted.
- Tokens, webhook URLs and long digit runs are redacted before anything is written.

## Demo

```sh
npm run platform:demo -- --full      # all six agents on fictional data
open reports/morning-intelligence.html
npm run platform -- approvals        # drafted actions, all pending
npm run platform -- ask "what happened with CSV export?"
```

Scenario: "While I sleep, analyze my finances, monitor my selected investments, identify unnecessary subscriptions, check my GitHub repository for critical issues and prepare a report for tomorrow morning."

1. The builder picks finance, research, subscriptions, engineering and adds monitoring. It asks for the GitHub repo if none is known.
2. The demo grants read access as the demo user (a real user does this with `grant`), then activates.
3. finance, research, engineering and customer start together; subscriptions waits for finance; monitoring runs last.
4. Findings are validated, ranked and correlated; research is saved to threads.
5. The report puts what needs attention first and pending approvals in their own section.

Sample from a real demo run (all data fictional):

```
Tasks: 6 completed, 0 failed. Findings: 28. Pending approvals: 7.
[critical] Escalate to a human: legal request in c-8 (customer)
[high] CloudNotes free trial ends in 3 days, then $9.99/month (subscriptions)
[high] AAPL: 3 negative developments in 7 days (research)
[high] Critical issue #42: CSV export returns 500 for large workspaces (engineering)
[high] Connected findings on "export" from engineering and customer and monitoring
7 action(s) wait for your approval
```

## Commands

`demo`, `build "<sentence>"`, `workflows`, `set <id> key=value`, `grant|revoke <domain>`, `activate <id>`, `run <id>`, `tick`, `event <name>`, `cancel [runId]`, `approvals`, `approve|reject <id>`, `execute <id>`, `ask <question>`. Use `npm run platform -- <command>`. The role comes from `NIGHTSHIFT_ROLE` (default owner). `tick` is meant to be called by cron; a nightly workflow starts at most once per window.

## Tests

`npm run test:platform` covers each agent alone, parallel and dependent execution, retries, timeouts, failure skipping, validation of bad output, approval and role restrictions, scheduling and event dedupe, cancellation, resume, the live GitHub adapter (against a local server), report content, notifications, token leakage and research memory. `npm test` runs the original pull-the-plug test and then these.

## Differentiators

- Agents can only suggest or draft; a person approves, and nothing here executes real actions.
- Every finding carries evidence, source, reason and a demo label.
- The manager checks agent output instead of trusting it, and says when a task failed.
- Crash-safe, with persisted task state and a duplicate-run guard.
- Notifies only when something needs attention.

## Limits and roadmap

- No real bank, market or support integration yet; rules are keyword and threshold based.
- JSON files instead of PostgreSQL; one process instead of a Redis queue.
- Workflow schedule supports nightly, once and two events; weekly schedules are not built.
- Next: provider adapters behind `registerAdapter`, a Flip MCP adapter (needs the user's own login), a server-backed UI with approve buttons, an LLM-backed builder that still produces the same structured workflow, and a Postgres store.
