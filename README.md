# Night Shift: a tech-debt night crew

Two agents that work through your SonarQube issues overnight, plus a closing report step. Built for the WeMakeDevs Night Shift hackathon (Sonar and Future AGI). **Built with Tirion and runs on [Omega](https://github.com/future-agi/omega)** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`, all 1.4.2).

## What the agents do

| Agent | Job |
| --- | --- |
| **Scanner** | Reads open issues from SonarQube (`SONAR_TOKEN`, `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY`, `SONAR_HOST_URL`, default `https://sonarcloud.io`). With those unset it uses a fixed local list against `demo/legacy.js` and writes `state/issues.json`, so the shift can always run and be demoed. |
| **Fixer** | Picks issues that are safe to auto-fix: a known local rule, a file and line, not a security issue, not a blocker, not a refactor. Hands each one to Tirion headlessly. If Tirion is missing it records a no-op checkpoint and marks the issue **needs human**; it does not crash. |
| Report step (not an agent) | Writes `reports/morning-report.md`: fixed, failed, stopped and resumed, needs a human. It only states what the state files show. |

The exact command the Fixer runs for each issue (also printed in the log and the report):

```
tirion -C <project> --prompt '<fix this issue: rule, file, line, message ...>' --mode build --access workspace --format text
```

The crew is one Omega workflow: `input -> scan -> plan -> fix -> report -> output`. Each agent and the report step is an Omega tool called by a `toolStep`, and the workflow runner writes a checkpoint after every step. The model route is the Claude Code subscription already on the machine, used through Tirion; no API key is needed or read.

`@future-agi/omega-sdk` supplies `tool()` and `@future-agi/omega-core` the workflow runner. `@future-agi/omega-memory` is installed but not used yet; the crew keeps its memory in `state/`.

## Install

Needs Node 22 or newer and, for live fixes, Tirion signed in on the machine.

```sh
npm install
cp .env.example .env   # optional: add SonarQube credentials
```

SonarQube Cloud is connected as organization `sb109201`, project `sb109201_NIGHTSHIFT_AI_AGENT_SONARQUBE`, at `https://sonarcloud.io`. Those values are in `sonar-project.properties`. Put `SONAR_TOKEN` in `.env`, and the same organization and project key if you need to override them.

## Run

```sh
npm start            # one night shift, dry run: walks every step, Tirion is checked but not asked to edit
npm run shift:live   # same, but Tirion edits files to fix the picked issues
```

A dry run is the default because a live run spends model time and changes files. Live fixes land in the working tree and are never committed. Review them with `git diff`, then rescan in SonarQube. A fix counts as done only when Tirion exited 0 **and** the file changed.

Settings (all in `.env.example`): `NIGHTSHIFT_LIVE`, `NIGHTSHIFT_MAX_FIXES` (default 5), `NIGHTSHIFT_FIX_TIMEOUT_MS`, `NIGHTSHIFT_STEP_DELAY_MS`, `TIRION_BIN`, `NIGHTSHIFT_ROOT`.

## Six-hour run

Leave this running and do not touch it. The machine needs to stay awake (plugged in, lid open).

```sh
npm run overnight
```

It stays up for `NIGHTSHIFT_FOR_MS` (default 6 hours). If no shift has finished, it runs one dry shift. After that it checks in every `NIGHTSHIFT_INTERVAL_MS` (default 10 minutes), writes a timestamped line to `runs/overnight.log`, and does not start the same shift again.

## Where things live

- `state/` saved progress: `shift.json` (run id, starts, signals), `checkpoint.json` (Omega checkpoint), `issues.json`, `plan.json`, `fixes.json`.
- `runs/shift-<id>.log` a timestamped line for every step and every Tirion command.
- `reports/morning-report.md` the morning report.

`runs/`, `state/`, and `reports/` are committed so the latest shift is visible on GitHub. The next run rewrites them.

## Crash safety and the pull-the-plug test

Every step saves to `state/` before the next starts, using write-then-rename so a kill mid-write leaves the last good file. Inside the `fix` step, `fixes.json` is updated around every Tirion call. A shift left `running` is continued by the next start: finished steps and finished fixes are skipped, and a fix cut off mid-call runs again. A shift marked `finished` makes the next start a new night.

Try it by hand:

```sh
NIGHTSHIFT_STEP_DELAY_MS=3000 npm start    # then, in another terminal:
pkill -TERM -f src/index.mjs               # or press Ctrl-C
npm start                                  # logs RESUMING and carries on
```

Or run the automated version. It uses a scratch folder and checks that the scanner is not rerun and a finished fix is not redone:

```sh
npm test                                # SIGTERM
node scripts/pull-the-plug.mjs --hard   # SIGKILL, no handler runs
```

## Limits

- The local issue list is a demo, not a SonarQube scan. If a SonarQube read fails, the Scanner says so and falls back to it.
- The safe-rule list in `src/planner.mjs` (the Fixer) is short on purpose; extend it as you gain trust.
- Fixes are not verified by a rescan inside the shift.

License: MIT.
