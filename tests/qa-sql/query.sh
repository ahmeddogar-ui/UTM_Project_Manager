#!/usr/bin/env bash
# Query runner for the UTMSU PM production DB.
# Reads PGURL from .env.test.local, percent-encodes the password (the CLI
# requires it and the real password contains '@'), and never echoes the URL.
#
#   ./q.sh "select 1;"        -- inline SQL
#   ./q.sh -f path/to.sql     -- SQL file
set -euo pipefail

PROJ="c:/Users/Ahmed/Desktop/UTMSU PM/integration_test"
RAW="$(grep '^PGURL=' "$PROJ/.env.test.local" | cut -d= -f2-)"

# Split userinfo from host at the LAST '@' so an '@' inside the password is safe.
PREFIX="${RAW%@*}"          # postgresql://user:pass
HOSTPART="${RAW##*@}"       # host:port/db
SCHEME="${PREFIX%%://*}"
USERPASS="${PREFIX#*://}"
USER_="${USERPASS%%:*}"
PASS="${USERPASS#*:}"

# Percent-encode the password.
ENC="$(printf '%s' "$PASS" | od -An -tx1 -v | tr -d '\n ' | sed 's/../%&/g')"
ENC="$(printf '%s' "$PASS" | python3 -c 'import sys,urllib.parse; sys.stdout.write(urllib.parse.quote(sys.stdin.read(),safe=""))' 2>/dev/null || printf '%s' "$ENC")"

DBURL="${SCHEME}://${USER_}:${ENC}@${HOSTPART}"

cd "$PROJ"
exec npx --no-install supabase db query --db-url "$DBURL" "$@"
