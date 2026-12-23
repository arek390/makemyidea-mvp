#!/bin/sh
set -eu

launcher_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_dir=$(CDPATH= cd -- "$launcher_dir/../.." && pwd)
cd "$project_dir"

# Load the project environment before Node imports the launcher. Never print it.
exec node --env-file="$project_dir/.env.local" "$launcher_dir/browser.mjs" live \
  --approval "$launcher_dir/prepared-human-browser/approval.APPROVED.json" \
  --port 5191
