#!/usr/bin/env bash
# Commit only reports/, state/, and runs/, then push to main.
# A rebase conflict on those generated files keeps this night's copy.
set -euo pipefail

message="${1:?commit message required}"

git add -- reports state runs
if git diff --cached --quiet; then
  echo "No shift output changes to publish."
  exit 0
fi

unexpected="$(git diff --cached --name-only | grep -Ev '^(reports|state|runs)/' || true)"
if [ -n "$unexpected" ]; then
  echo "Refusing to publish files outside reports/, state/, and runs/."
  printf '%s\n' "$unexpected"
  exit 1
fi

if git grep --cached -I -E 'hooks\.slack\.com/services/|discord(app)?\.com/api/webhooks/|ghp_[A-Za-z0-9]|github_pat_' -- reports state runs; then
  echo "Refusing to publish reports that contain a secret."
  exit 1
fi

git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" commit -m "$message"

resolve_output_conflicts() {
  while [ -d .git/rebase-merge ] || [ -d .git/rebase-apply ]; do
    conflicts="$(git diff --name-only --diff-filter=U || true)"
    unexpected_conflicts="$(printf '%s\n' "$conflicts" | grep -Ev '^(reports|state|runs)/' | grep -v '^$' || true)"
    if [ -n "$unexpected_conflicts" ]; then
      echo "Rebase conflict outside reports/, state/, and runs/."
      printf '%s\n' "$unexpected_conflicts"
      git rebase --abort || true
      return 1
    fi
    # During rebase, --theirs is the commit being replayed: this night's outputs.
    git checkout --theirs -- reports state runs
    git add -- reports state runs
    if ! GIT_EDITOR=true git rebase --continue; then
      if [ ! -d .git/rebase-merge ] && [ ! -d .git/rebase-apply ]; then
        return 1
      fi
    fi
  done
}

for attempt in 1 2 3 4 5; do
  if git push origin HEAD:main; then
    exit 0
  fi
  git fetch origin main
  if git rebase --autostash origin/main; then
    continue
  fi
  if ! resolve_output_conflicts; then
    exit 1
  fi
done

echo "Could not push shift outputs to main."
exit 1
