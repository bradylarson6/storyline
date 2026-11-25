#!/bin/bash
# Prompt for the credentials the catalog scripts need and append them to
# .env.local (which is gitignored).
#
# Run this yourself in a terminal. Passwords are read with `read -s`, so they
# are never echoed to the screen and never enter your shell history.
set -euo pipefail
cd "$(dirname "$0")/.."
ENV_FILE=".env.local"

printf 'Credentials are written to %s and never leave this machine.\n\n' "$ENV_FILE"

read -r  -p "Metron username: " METRON_USERNAME
read -rs -p "Metron password: " METRON_PASSWORD; echo
read -rs -p "Supabase service_role key: " SUPABASE_SERVICE_ROLE_KEY; echo

if [ -z "$METRON_USERNAME" ] || [ -z "$METRON_PASSWORD" ] || [ -z "$SUPABASE_SERVICE_ROLE_KEY" ]; then
  echo "One or more values were empty. Nothing written." >&2
  exit 1
fi

# Drop any previous copies so re-running replaces rather than duplicates.
if [ -f "$ENV_FILE" ]; then
  grep -vE '^(METRON_USERNAME|METRON_PASSWORD|SUPABASE_SERVICE_ROLE_KEY)=' "$ENV_FILE" > "$ENV_FILE.tmp" || true
  mv "$ENV_FILE.tmp" "$ENV_FILE"
fi

{
  printf 'METRON_USERNAME=%s\n' "$METRON_USERNAME"
  printf 'METRON_PASSWORD=%s\n' "$METRON_PASSWORD"
  printf 'SUPABASE_SERVICE_ROLE_KEY=%s\n' "$SUPABASE_SERVICE_ROLE_KEY"
} >> "$ENV_FILE"

chmod 600 "$ENV_FILE"
printf '\nWrote 3 credentials to %s (permissions 600).\n' "$ENV_FILE"
printf 'Keys now present: '
awk -F= '/^[A-Za-z_]+=/ {printf "%s ", $1}' "$ENV_FILE"
printf '\n'
