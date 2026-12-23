# Night Shift demo script (about 3 minutes)

Theme: every night shift ends with a handover. Our agents leave a morning report of what they did, what they fixed and what needs a person. It admits failures instead of hiding them.

## Before you start (once)

- `npm install` done, `.env` has `NIGHTSHIFT_LIVE=0` (dry run) and optional Slack/Discord/Google Chat webhooks.
- Keep the working tree clean so `git diff` stays meaningful.
- Have two terminals and a browser ready.

## 1. The crew survives a kill (60 s)

Say: "Two agents, a Scanner and a Fixer, work through SonarQube issues. If the process dies, it picks up from disk."

Terminal 1:

```sh
NIGHTSHIFT_STEP_DELAY_MS=4000 npm start
```

Terminal 2, while it is fixing:

```sh
pkill -TERM -f src/index.mjs
```

Back in terminal 1:

```sh
npm start        # logs RESUMING and carries on
```

Point at: the log line `RESUMING shift ... from checkpoint`, and that the scanner did not run again.

## 2. The handover (60 s)

```sh
open reports/morning-dashboard.html
```

Point at, in this order:

1. The headline and the "needs a person" box. Problems come first.
2. The counts: found, picked, fixed with the gate OK, failed, needs a person.
3. Timeline: the SIGTERM stop and the resume.
4. Quality gate card: merge-ready is "no" unless the gate says OK.
5. Voice note on the morning report: press play. Scanner, Fixer, and Reporter each read one line.

Say: "A fix only counts if Tirion changed the file, the quality gate is OK and the issue is closed. Tirion exiting 0 without a change is reported as a failure. A dry run says nothing was edited."

## 3. The recap (30 s)

```sh
open reports/morning-comic.html
```

Tap through the cards, open "What went wrong", tap an issue to read its note, press Copy summary. The title ("The Stubborn Night" and so on) follows the numbers, so a bad night is never called a win.

## 4. It reaches you (20 s)

Show the Slack, Discord or Google Chat message that arrived, and `reports/morning-digest.txt` (the email digest with links). If a fix passed the gate, show its "Solved: rule at file:line" alert.

Say: "The report says 'sent' only after a 2xx reply. Otherwise it says 'NOT delivered' or 'written to disk only'."

## 5. What went wrong, honestly (10 s)

Say: "Tonight Tirion exited 0 on some issues but changed nothing. The report called those failures. We would rather show that than a fake win."

## Optional: the platform layer (extra 60 s)

```sh
npm run platform:demo -- --full
open reports/morning-intelligence.html
npm run platform -- approvals
```

Say: "Six more agents on fictional demo data, all labelled demo. They only suggest or draft. A person approves, and nothing here really executes."

## If something goes wrong on stage

- No Tirion or no network: the dry run still walks every step and the report still writes.
- No webhooks set: the report says "written to disk only". That is the honest default.
- Page looks stale: run `npm start` again, or `node --input-type=module -e 'import {loadConfig} from "./src/config.mjs"; import {runReporter} from "./src/reporter.mjs"; await runReporter(loadConfig())'` to rewrite the reports from the saved state.

## Not claimed

- Platform-layer data is fictional, not real accounts or customers.
- Fixes are never committed or merged by the crew.
- Not affiliated with Flip.
