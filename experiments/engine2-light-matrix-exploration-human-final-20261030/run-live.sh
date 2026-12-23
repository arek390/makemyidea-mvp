#!/bin/sh
set -eu

launcher_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
project_dir=$(CDPATH= cd -- "$launcher_dir/../.." && pwd)
cd "$project_dir"

approval_file="$launcher_dir/prepared-human-browser/approval.APPROVED.json"
if [ ! -f "$approval_file" ]; then
  printf '%s\n' 'APPROVAL_REQUIRED: najpierw zatwierdź nowy scopeHash; approval.NOT-APPROVED.json nie uruchamia LIVE.' >&2
  exit 1
fi

# Load the project environment before Node imports the launcher. Never print it.
exec node --env-file="$project_dir/.env.local" "$launcher_dir/browser.mjs" live \
  --approval "$approval_file" \
  --port 5192
