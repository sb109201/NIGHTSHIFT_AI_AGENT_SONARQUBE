# Night Shift: a tech-debt night crew

Two agents that work through your SonarQube issues overnight, plus a closing report step. Built for the WeMakeDevs Night Shift hackathon (Sonar and Future AGI). **Built with Tirion and runs on [Omega](https://github.com/future-agi/omega)** (`@future-agi/omega-core`, `@future-agi/omega-sdk`, `@future-agi/omega-memory`, all 1.4.2).
## Built with

- [Tirion](https://www.sonarsource.com/) — Sonar’s coding agent, used to write and fix code
- [Omega](https://github.com/future-agi/omega) — Future AGI’s agent framework that runs the overnight crew
- [SonarQube Cloud](https://sonarcloud.io/summary/new_code?id=sb109201_NIGHTSHIFT_AI_AGENT_SONARQUBE) — scans the repo and decides whether a fix is merge-ready
- 
## What the agents do

| Agent | Job |
| --- | --- |
| **Scanner** | Reads open issues from SonarQube (`SONAR_TOKEN`, `SONAR_ORGANIZATION`, `SONAR_PROJECT_KEY`, `SONAR_HOST_URL`, default `https://sonarcloud.io`). With those unset it uses a fixed local list against `demo/legacy.js` and writes `state/issues.json`, so the shift can always run and be demoed. |
| **Fixer** | Picks issues that are safe to auto-fix: a known local rule, a file and line, not a security issue, not a blocker, not a refactor. Hands each one to Tirion headlessly. If Tirion is missing it records a no-op checkpoint and marks the issue **needs human**; it does not crash. |
| Report step (not an agent) | Writes `reports/morning-report.md` and `reports/morning-dashboard.html`: what went wrong and what needs a human first, then counts, each attempted issue, stops and resumes, and honest notes. It only states what the state files show. |

The exact command the Fixer runs for each issue (also printed in the log and the report):

```
tirion -C <project> --prompt '<fix this issue: rule, file, line, message ...>' --mode build --access workspace --format text
```

The crew is one Omega workflow: `input -> scan -> plan -> fix -> report -> output`. Each agent and the report step is an Omega tool called by a `toolStep`, and the workflow runner writes a checkpoint after every step. After Tirion edits a file, Omega runs a SonarQube analysis (`@sonar/scan`) and only marks the fix **merge-ready** when the quality gate is OK and the issue is no longer open (`state/merge-ready.json`). Nothing is auto-merged.

`@future-agi/omega-sdk` supplies `tool()` and `@future-agi/omega-core` the workflow runner. `@future-agi/omega-memory` stores the same progress in `state/omega-memory.json` and a hash-chained event log in `state/omega-events.jsonl`. A restart reads Omega memory when the JSON snapshot is missing.

## Install

Needs Node 22 or newer and, for live fixes, Tirion signed in on the machine.

```sh
npm install
# put SonarQube credentials in .env (file is gitignored)
```

SonarQube Cloud is connected as organization `sb109201`, project `sb109201_NIGHTSHIFT_AI_AGENT_SONARQUBE`, at `https://sonarcloud.io`. Those values are in `sonar-project.properties`. Put `SONAR_TOKEN` in `.env`, and the same organization and project key if you need to override them.

## Run

```sh
npm start            # one night shift, dry run: stays up and restarts itself if the shift process crashes
npm run shift:live   # same, but Tirion edits files to fix the picked issues
npm run serve        # serve reports/ on http://localhost:8080 (this is what Render runs)
```

On Render, `RENDER=true` is set, so `npm start` serves the committed morning reports and stays listening on `0.0.0.0:$PORT`. It does not run a night shift, so a restart cannot re-post Slack or Discord. Local `npm start` keeps the shift alive until it finishes. If the shift process dies at 3 AM, the supervisor starts it again from Omega memory. Ctrl-C stops it.

A dry run is the default because a live run spends model time and changes files. Live fixes land in the working tree and are never auto-committed. A fix counts as merge-ready only when Tirion exited 0, the file changed, the SonarQube quality gate is **OK**, and the issue is closed. Check `state/merge-ready.json` and `git diff` before you merge anything.

Settings (all in `.env`): `NIGHTSHIFT_LIVE`, `NIGHTSHIFT_MAX_FIXES` (default 5), `NIGHTSHIFT_FIX_TIMEOUT_MS`, `NIGHTSHIFT_STEP_DELAY_MS`, `TIRION_BIN`, `NIGHTSHIFT_ROOT`.

## Six-hour run (any time of day)

The duty window is six hours of wall clock, not “after dark.” Run it whenever you want:

```sh
npm run overnight
```

It stays up for `NIGHTSHIFT_FOR_MS` (default 6 hours). If a shift is unfinished, Omega resumes from Omega memory. If none has finished, it starts one (live or dry from `NIGHTSHIFT_LIVE`). After that it checks in every `NIGHTSHIFT_INTERVAL_MS` (default 10 minutes) and writes `runs/overnight.log`. If the shift process crashes, the supervisor restarts it immediately from Omega memory.

Omega saves progress so a crash continues on a machine that is still running. Closing a laptop lid stops the process; open it later and run `npm start` or `npm run overnight` again to resume from Omega memory.

cron-job.org starts the GitHub Actions workflow `.github/workflows/overnight.yml` every day at **02:00 IST** with `workflow_dispatch`. GitHub's own `schedule` cannot be trusted to start on the minute. The GitHub 02:00 schedule stays only as a late fallback, and any second full start the same night exits if a full overnight run already began. The free Render web service only serves reports. That workflow runs `npm run overnight` for just under six hours, then exits. If that process dies, the same job restarts it from Omega memory. The job also checkpoints `reports/`, `state/`, and `runs/` to `main` while it runs. That run does not depend on this laptop. Add `SONAR_TOKEN`, `GEMINI_API_KEY`, `SLACK_WEBHOOK_URL` and `DISCORD_WEBHOOK_URL` as repository Actions secrets. The chat webhooks are optional: with them unset the report step writes to disk only. Render keeps the same webhook names, but that service only serves reports and does not send chat. The Gemini key comes from Google AI Studio and can use the free tier. The job installs dependencies with lifecycle scripts off, then installs a pinned Tirion CLI archive after checking its SHA-256. Tirion on the runner reads the Gemini key from `GEMINI_API_KEY` through `.github/tirion-ci-settings.toml` and uses `gemini-4-hydrogen`. The hosted run is live (`NIGHTSHIFT_LIVE=1`): Tirion edits safe issues in the runner checkout, and the job uploads the report, state, and `runs/tirion-fixes.patch`. After the shift it commits only `reports/`, `state/`, and `runs/` to `main`, so Render redeploys the morning dashboard. Tirion source fixes are not committed or merged. A finished shift left in the checkout from an earlier night does not block the new run. Scheduled runs start only after this workflow is on `main`. You can also start it by hand from the Actions tab (`workflow_dispatch`).

## Morning dashboard

After a shift, open the dashboard straight from disk; no server is needed:

```sh
open reports/morning-dashboard.html     # macOS; on Linux use xdg-open, or double-click the file
```

It is one static file built from `state/*.json` and the shift log only. It is a snapshot of the last shift, not a live SonarQube scan. The overview is a night log window and a morning report, both filled from that snapshot. Each nav item opens its own page: overview, attention, issues, quality gate, pipeline, timeline, and notes. Log lines and morning-report lines open the matching page. Each issue, pipeline step, and timeline moment opens its own page, with the saved note and, when they can be built without a token, links to the SonarQube issue and the file on GitHub. Failures are never hidden: Tirion exiting 0 without changing the file is a failure, a quality gate that is not OK is not fixed, a dry run says nothing was edited (unless the state shows Tirion already ran), and local demo issues are labelled as not a real SonarQube scan. The report step rewrites the page every time it runs, so it matches the latest state. `SONAR_TOKEN` is never written into a report.

Solved alerts: when a fix is truly solved (Tirion edited the file, the quality gate is OK and the issue is closed), the report step sends one short "Solved: rule at file:line" alert to every channel you configured: Slack (`SLACK_WEBHOOK_URL`), Discord (`DISCORD_WEBHOOK_URL`), Google Chat (`GOOGLE_CHAT_WEBHOOK_URL`, from Chat space settings, Apps and integrations, Webhooks) and email (Resend). Use a Gmail address as `DIGEST_EMAIL_TO` and Gmail notifies your phone. Failed, pending-gate and dry-run fixes never send a solved alert. A fix is marked `notifiedAt` in `state/fixes.json` only after a 2xx reply, so it is not sent twice, and a failed send is retried by the next report step and listed under what went wrong. A dry run solves nothing, so it sends nothing. If the process is killed between the send and the save, the alert may be sent again. This is not a phone push app: there is no Firebase or Android push.

Optional chat message: put `SLACK_WEBHOOK_URL`, `DISCORD_WEBHOOK_URL` and/or `GOOGLE_CHAT_WEBHOOK_URL` in `.env` (create the webhook under Slack Incoming Webhooks, or Discord Edit Channel, Integrations, Webhooks). The report step then writes a six-line `reports/morning-message.txt` and posts it to each webhook that is set (10 second timeout). The reports claim delivery only after the webhook answers 2xx. Discord answers success with 204, and the report says `sent to Discord`. A failed send is listed under what went wrong and never fails the shift. The webhook URL is never written to a file or log. With neither variable set the step skips it silently and says the report was written to disk only. Voice is never sent anywhere.

Night recap: the report step always writes `reports/morning-comic.html`, a tap-through morning story. Tap, swipe, or use the arrow keys. Hold to pause. Chapters opens the story index. The story leads with what needs you, then the Scanner, the Fixer, open notes, a tappable timeline, earlier nights from `runs/shift-*.log`, badges, merge-ready, and a closing poster whose counts jump back to the matching card. Earlier-night lines come only from those logs. An unfixed issue note appears only after a tap. There are no URLs, prompts, or tokens. The title and colours follow the numbers, a night with trouble is never called a win, and local demo issues and dry runs are labelled as such. Open it with `open reports/morning-comic.html`. It is a static page and is never sent anywhere.

Voice note: the report step always writes `reports/morning-voice.txt`, a short script where the Scanner, Fixer and Reporter each read one line (counts, trouble first, merge-ready, stops and resumes; no issue text, URLs or tokens). Where the macOS `say` command exists it also renders `reports/morning-voice.m4a`. The morning dashboard shows a player on the morning report and a Voice note page with the spoken script. Press play to hear it. Nothing plays by itself and nothing is sent anywhere. The report says whether audio was made. Elsewhere only the script is written, and the dashboard shows that script.

Email digest: the report step always writes `reports/morning-digest.txt`: a subject line, what went wrong, then one entry per attempted issue with a GitHub link to the file and line, and a SonarQube issue link when the issues came from SonarQube. It is emailed through [Resend](https://resend.com) only when `RESEND_API_KEY`, `DIGEST_EMAIL_TO` (comma-separated) and `DIGEST_EMAIL_FROM` are all set in `.env`; the reports say it was sent only after Resend answers 2xx, and a failed send never fails the shift. Fixes are never committed, so GitHub links point at the file on the current branch, not at the uncommitted change; use `git diff` or push a branch first. The dashboard and log links are `file://` paths on the machine that ran the shift. If a shift is killed after the send but before it is checkpointed, the resumed shift sends again.

## Where things live

- `state/` saved progress: `shift.json` (run id, starts, signals), `checkpoint.json` (Omega checkpoint), `issues.json`, `plan.json`, `fixes.json`, `omega-memory.json` and `omega-events.jsonl` (Omega memory).
- `runs/shift-<id>.log` a timestamped line for every step and every Tirion command.
- `reports/morning-report.md` the morning report (markdown).
- `reports/morning-dashboard.html` the morning dashboard, with a page for each part of the shift.
- `reports/morning-message.txt` optional six-line chat message (see above).
- `reports/morning-digest.txt` the email digest, with links to every attempted issue.
- `reports/morning-comic.html` the tap-through night recap.
- `reports/morning-voice.txt` the voice note script, and `reports/morning-voice.m4a` its audio (macOS only). The dashboard plays that audio.

`runs/`, `state/`, and `reports/` are committed so the latest shift is visible on GitHub. The next run rewrites them.

## Crash safety and the pull-the-plug test

Every step saves to Omega memory and `state/` before the next starts, using write-then-rename so a kill mid-write leaves the last good file. Inside the `fix` step, `fixes.json` is updated around every Tirion call. `npm start` keeps a supervisor up: if the shift process dies, it starts again from Omega memory, finished steps and finished fixes are skipped, and a fix cut off mid-call runs again. A shift marked `finished` makes the next start a new night. Ctrl-C stops the supervisor.

Try it by hand:

```sh
NIGHTSHIFT_STEP_DELAY_MS=3000 npm start    # then, in another terminal:
pkill -KILL -f src/index.mjs               # the supervisor restarts the shift and logs RESUMING
```

Or run the automated version. It uses a scratch folder and checks that the scanner is not rerun and a finished fix is not redone:

```sh
npm test                                # SIGTERM resume, crash restart, Omega memory restore
npm run coverage                        # same tests, and writes coverage/lcov.info for SonarQube
node scripts/pull-the-plug.mjs --hard   # SIGKILL, no handler runs
```

## Platform layer: agents, workflows, approvals

Beside the SonarQube crew there is a multi-agent layer in `src/platform/`: finance, research, subscriptions, engineering, customer and monitoring agents, run by an orchestrator that validates every result. Agents only suggest or draft; a person approves, and nothing here moves money, cancels or sends on its own. Finance, market, support and system data are **fictional demo data** (labelled as such); GitHub is read live only when `GITHUB_TOKEN` and `GITHUB_REPO` are set.

```sh
npm run platform:demo -- --full     # demo run, writes reports/morning-intelligence.{md,html,txt}
npm run platform -- build "Every night, analyze my spending and identify unnecessary subscriptions"
npm run platform -- approvals       # drafted actions waiting for a decision
npm run test:platform               # platform tests (npm test runs these too)
```

Design, diagrams, safety model, demo scenario and limits: [docs/PLATFORM.md](docs/PLATFORM.md). Not affiliated with Flip.

## Limits

- The local issue list is a demo, not a SonarQube scan. If a SonarQube read fails, the Scanner says so and falls back to it.
- The safe-rule list in `src/planner.mjs` (the Fixer) is short on purpose; extend it as you gain trust.
- Fixes are verified by a CI scan after Tirion edits. That scan needs SonarQube Cloud Automatic Analysis turned off for this project.
- Tirion is not allowed to keep edits under `runs/`, `state/`, or `reports/`. Those folders are restored after each fix so tonight's shift id stays intact.

License: MIT.
