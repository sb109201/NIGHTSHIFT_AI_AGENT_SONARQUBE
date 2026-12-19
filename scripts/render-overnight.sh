#!/usr/bin/env bash
# Render cron entry: put the Tirion CLI on PATH, then run the 6-hour duty window and exit.
set -euo pipefail
export PATH="${HOME}/.local/bin:${PATH}"
exec npm run overnight
