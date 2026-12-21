# PLAN: tech-debt night shift on Omega

Goal: two Omega agents work through open SonarQube issues overnight, save progress to disk, and resume after a kill.

## Agents

1. **Scanner** (`src/scanner.mjs`): reads open issues from SonarQube (`/api/issues/search`, token from env). With no credentials, or on a read error, it uses a fixed local list against `demo/legacy.js`. Writes `state/issues.json`.
2. **Fixer** (`src/planner.mjs`): selects safe issues (known local rule, file and line, not security, not blocker, not a refactor), then hands each to `tirion --prompt` headlessly. Writes `state/plan.json` and `state/fixes.json`. After Tirion edits, `src/sonar-gate.mjs` runs `@sonar/scan`, checks the quality gate, and only marks `fixed` / merge-ready when the gate is OK and the issue is closed. If Tirion is missing it records a no-op checkpoint and marks the issue `needs_human`.

The morning report (`src/reporter.mjs`) is a plain closing step in the workflow, not a third agent. It only states what the state files show.

## Omega patterns used

- **Crash-safe workflow**: one Omega workflow `input -> scan -> plan -> fix -> report -> output`. A checkpoint is written to Omega memory and `state/checkpoint.json` (atomic write-then-rename) after every step, and a restart calls `runner.resume` from it. Inside `fix`, progress is saved around every Tirion call; finished fixes are skipped and a fix cut off mid-call runs again.
- **Omega memory**: `@future-agi/omega-memory` `FileMemoryStore` in `state/omega-memory.json` plus the event log in `state/omega-events.jsonl`. A restart restores missing JSON snapshots from memory.
- **Crash restart**: `src/watch.mjs` supervises one shift and starts it again if the process dies. `scripts/overnight.mjs` stays on duty for a set window, checks in on an interval, starts a shift if none has finished, resumes one left `running`, and never starts the same shift twice. `npm run overnight`.

## Logging

Every step event and every Tirion command is a timestamped line in `runs/shift-<id>.log`. The scheduler writes `runs/overnight.log`.

## Files

| Path | Purpose |
| --- | --- |
| `src/config.mjs` | paths and env settings |
| `src/store.mjs` | atomic JSON, timestamped log |
| `src/workflow.mjs` | Omega workflow, tools, checkpoint saver |
| `src/memory.mjs` | Omega FileMemoryStore and event log |
| `src/index.mjs` | one shift, resume, signal handling |
| `src/watch.mjs` | restart the shift process after a crash |
| `scripts/overnight.mjs` | scheduler |
| `scripts/pull-the-plug.mjs` | kill and resume test (`npm test`) |
| `scripts/crash-restart-test.mjs` | supervisor restart and memory restore test |
| `.env` | all settings (gitignored) |
| `README.md` | setup and run steps |

## Constraints

- No `npm install`, no clones, nothing from `node_modules` read. Only the three `@future-agi` packages at 1.4.2.
- Dry run by default; live edits only with `NIGHTSHIFT_LIVE=1`. Fixes are never committed.
- SonarQube stays green: no unused variables, no empty catch blocks, no hard-coded secrets, small functions in `src/` and `scripts/`. `demo/legacy.js` is the deliberate demo target and is excluded from nothing, so it is the fixer's input, not part of the code under test.

## Steps

1. [x] Write PLAN.md.
2. [ ] Review `src/` and `scripts/` against this plan; make the report a plain step, not an agent.
3. [ ] Run `npm test` (pull-the-plug, SIGTERM and SIGKILL) and a dry-run shift.
4. [ ] Update README (two agents, setup steps) and check `.env`.
5. [ ] Check the logs under `runs/` are timestamped for every step.
