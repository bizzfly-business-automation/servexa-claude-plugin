#!/bin/sh
# Stores this repository's Servexa credentials for the Codex plugin in .codex/servexa.local.json and makes sure git ignores that file.
# The token is read from a hidden prompt and never printed. Run it from the root of the repository you will open in Codex:
#   sh <path to plugin>/scripts/set-servexa-token.sh "https://<your servexa>/api/v1"
# A docs token belongs to ONE Servexa application, so each repository has its own file.
set -eu

base_url="${1:-}"
case "$base_url" in
  https://*|http://localhost|http://localhost:*|http://localhost/*|http://127.0.0.1|http://127.0.0.1:*|http://127.0.0.1/*) ;;
  *) echo 'Usage: set-servexa-token.sh <base url>. It must start with https:// (plain http only for localhost).' >&2; exit 1 ;;
esac

printf 'Paste the Servexa docs token (input hidden): ' >&2
stty -echo 2>/dev/null || true
IFS= read -r token || true
stty echo 2>/dev/null || true
printf '\n' >&2
token=$(printf '%s' "$token" | tr -d '[:space:]')
case "$token" in
  sgt_*) ;;
  *) echo 'That is not a Servexa docs token (it starts with sgt_).' >&2; exit 1 ;;
esac
case "$token$base_url" in
  *'"'*|*'\'*) echo 'The token or base URL contains a quote or backslash; refusing.' >&2; exit 1 ;;
esac

mkdir -p .codex
umask 077
printf '{\n  "SERVEXA_BASE_URL": "%s",\n  "SERVEXA_GUIDE_TOKEN": "%s"\n}\n' "$base_url" "$token" > .codex/servexa.local.json

entry='.codex/servexa.local.json'
if ! { [ -f .gitignore ] && grep -qxF "$entry" .gitignore; }; then
  if [ -s .gitignore ] && [ -n "$(tail -c 1 .gitignore)" ]; then printf '\n' >> .gitignore; fi
  printf '%s\n' "$entry" >> .gitignore
  echo "Added $entry to .gitignore"
fi

echo "Saved SERVEXA_BASE_URL and SERVEXA_GUIDE_TOKEN to .codex/servexa.local.json"
echo 'Start a new Codex session in this repository, then run $servexa-status. Never commit that file.'
