#!/usr/bin/env bash
# Starts an image next to the mock and signs in, then once more behind a proxy that signs people in.
# usage: scripts/smoke-test.sh IMAGE (Linux: the container shares the host's network to reach the mock)
set -euo pipefail

image=${1:?usage: smoke-test.sh IMAGE}
name=needle-smoke-test
url=http://127.0.0.1:18080

finish() {
  status=$?
  [ "$status" = 0 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null 2>&1 || true
  [ -z "${mock:-}" ] || kill "$mock" 2>/dev/null || true
}
trap finish EXIT

start() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker run -d --name "$name" --network host --read-only --cap-drop ALL --security-opt no-new-privileges:true \
    -e LISTEN=127.0.0.1:18080 "$@" "$image" >/dev/null
  for _ in $(seq 30); do
    docker exec "$name" /needle-web-player -health && return
    sleep 0.5
  done
  echo "it doesn't get healthy" >&2
  exit 1
}

node mock/mock.ts &
mock=$!

start -e NAVIDROME_URL=http://127.0.0.1:4599
grep -q '<title>needle' <<<"$(curl -fsS "$url/")" || { echo "the page is missing" >&2; exit 1; }
salt=abcdefgh12345678
token=$(printf 'demo%s' "$salt" | md5sum | cut -d' ' -f1)
cookie=$(curl -fsS -D - -o /dev/null -H 'X-Needle: 1' -d "{\"u\":\"demo\",\"t\":\"$token\",\"s\":\"$salt\"}" "$url/session" | sed -n 's/^[Ss]et-[Cc]ookie: \([^;]*\).*/\1/p')
grep -q '"status":"ok"' <<<"$(curl -fsS -H "Cookie: $cookie" "$url/rest/ping")" || { echo "no answer from the mock" >&2; exit 1; }

start -e USER_HEADER=Tailscale-User-Login
grep -q '"user":"ada"' <<<"$(curl -fsS -H 'Tailscale-User-Login: ada' "$url/session")" || { echo "the proxy's name got lost" >&2; exit 1; }
echo "both ways work"
