#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

# Starts Hestia and the program at home, both from their Compose files, and lets an app use a service through the two.
# It takes the images hestia-core, hestia-link, hestia-proxy, hestia-caddy and hestia-sidecar as they are.
#
# Hestia has no certificate here, so the program must see it at `localhost`: for that part it runs in the host's network,
# which is also one of the ways the guide describes.
set -euo pipefail
cd "$(dirname "$0")/.."
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME
unset HESTIA_PUBLIC_URL HESTIA_LOCAL_PORT HESTIA_BRAND_NAME HESTIA_HOME_LINK HESTIA_PROXY
unset HESTIA_SIDECAR_ADDRESS HESTIA_SIDECAR_NAMES HESTIA_SIDECAR_PLAIN_HTTP

free_port() {
  local port
  while port=$((RANDOM % 20000 + 20000)); do
    if ! (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "$port" && return; fi
  done
}

work=$(mktemp -d)
project="hestia-sidecar-check-$$"
HESTIA_LOCAL_PORT=$(free_port)
export HESTIA_LOCAL_PORT HESTIA_SIDECAR_IMAGE=hestia-sidecar
url="http://localhost:$HESTIA_LOCAL_PORT"
http=$(free_port) https=$(free_port) service=$(free_port)
marker="never-in-the-log-$$"

cat > "$work/ports.yaml" <<YAML
services:
  sidecar:
    ports: !override ["127.0.0.1:$http:7480", "127.0.0.1:$https:7443"]
YAML
cat > "$work/host.yaml" <<YAML
services:
  sidecar:
    network_mode: host
    hostname: !reset null
    ports: !reset null
    extra_hosts: !reset null
    environment:
      HESTIA_SIDECAR_HTTP: 127.0.0.1:$http
      HESTIA_SIDECAR_HTTPS: 127.0.0.1:$https
YAML
hestia() { docker compose -p "$project" --env-file /dev/null -f compose.yaml "$@"; }
home() { docker compose -p "$project-home" --env-file /dev/null -f apps/sidecar/compose.yaml -f "$work/$way.yaml" "$@"; }
way=ports

step() { echo "- $*"; }
fail() {
  echo "FAILED: $*" >&2
  exit 1
}
clean_up() {
  local result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    echo "The check failed. The end of the logs:" >&2
    { hestia logs --tail 20; home logs --tail 20; } 2>&1 | sed -E 's/(Setup (token|code): ).*/\1(hidden)/' >&2 || true
  fi
  docker rm -f "$project-service" >/dev/null 2>&1 || true
  home down --volumes --timeout 5 >/dev/null 2>&1 || true
  hestia down --volumes --timeout 5 >/dev/null 2>&1 || true
  rm -rf "$work"
  if [ "$result" -eq 0 ]; then echo "Everything passed."; fi
  exit "$result"
}
trap clean_up EXIT
trap 'exit 130' INT TERM

quietly() { "$@" >"$work/output" 2>&1 || { cat "$work/output" >&2; fail "$*"; }; }
wait_for() {
  for _ in $(seq 40); do
    if curl -kfsS -o "$work/answer" "$1" 2>/dev/null; then return; fi
    sleep 1
  done
  fail "$1 does not answer"
}
in_browser() {
  docker run --rm --network "container:$(hestia ps -q caddy)" \
    -v "$PWD/apps/core/src/compose-check.ts:/app/src/compose-check.ts:ro" \
    hestia-core bun src/compose-check.ts "$1" "$url" "${2:-}" || fail "$1"
}
pass=
# ask <path> <body>: as the person's browser does, at the pages of the program at home.
ask() {
  local status
  status=$(curl -sS -b "$work/cookies" -c "$work/cookies" -o "$work/answer" -w '%{http_code}' \
    -H "Origin: http://localhost:$http" -H "X-Hestia-Home-Pass: $pass" -d "$2" "http://localhost:$http$1")
  [ "${status:0:1}" = 2 ] || fail "$1 answers $status: $(cat "$work/answer")"
  # Signing in gives one; the cookie alone opens nothing.
  if grep -q '^{"pass":' "$work/answer"; then pass=$(cut -d'"' -f4 "$work/answer"); fi
}
app_uses_service() {
  docker run --rm --network host \
    -v "$PWD/apps/sidecar/src/check.ts:/app/src/check.ts:ro" -v "$PWD/apps/sidecar/src/testing.ts:/app/src/testing.ts:ro" \
    hestia-sidecar bun src/check.ts "$url" "$(in_browser appToken)" "$code" "$marker" || fail "the app got no answer"
}

step "the program at home starts, and its pages answer on the ports of its Compose file"
quietly home up -d --pull never --wait
wait_for "http://localhost:$http/"
grep -q '<div id="root">' "$work/answer" || fail "these are not its pages"
wait_for "https://localhost:$https/"
status=$(curl -sS -o "$work/answer" -w '%{http_code}' -H 'Host: cellar.example' "http://localhost:$http/")
[ "$status" = 403 ] || fail "without HTTPS it answers to another name: $status"

step "the certificate is the one named in the log, and stays after an update"
fingerprint() { home logs --no-log-prefix sidecar | grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' | tail -1; }
served() { openssl s_client -connect "127.0.0.1:$https" </dev/null 2>/dev/null | openssl x509 -noout -fingerprint -sha256 | cut -d= -f2; }
first=$(fingerprint)
[ "$(served)" = "$first" ] || fail "another certificate is served"

step "it is no root, cannot write outside its data, and keeps that to itself"
[ "$(home exec -T sidecar id -u)" != 0 ] || fail "it runs as root"
if home exec -T sidecar sh -c 'echo x > /app/x' 2>/dev/null; then fail "it can change its own code"; fi
[ "$(home exec -T sidecar stat -c %a /data)" = 700 ] || fail "/data is open to others"
[ -z "$(home exec -T sidecar find /data -perm /077)" ] || fail "a file in /data is open to others"

step "Hestia starts, and the program at home once more, in the host's network"
quietly hestia up -d --no-build
wait_for "$url/healthz"
in_browser setUp "$(hestia logs --no-log-prefix core | sed -n 's/^Setup token: //p')"
way=host
quietly home up -d --pull never --wait
wait_for "http://localhost:$http/"
[ "$(served)" = "$first" ] || fail "the certificate has changed"

step "the person sets it up, and links an app in the terminal"
docker run -d --rm --name "$project-service" --network host -e PORT="$service" hestia-core bun -e '
  Bun.serve({ hostname: "127.0.0.1", port: process.env.PORT, fetch: async (request) => {
    const { pathname, search } = new URL(request.url);
    return new Response(`${pathname}${search} ${await request.text()}`);
  } })' >/dev/null
ask /api/setup "{\"code\":\"$(home logs --no-log-prefix sidecar | sed -n 's/^Setup code: //p' | tail -1)\",\"password\":\"synthetic correct horse\"}"
quietly home exec -T sidecar hestia-sidecar connect "$(in_browser addHome)"
ask /api/services "{\"name\":\"Echo\",\"address\":\"http://127.0.0.1:$service\",\"classes\":[]}"
home exec -T sidecar hestia-sidecar link Notes --service Echo >"$work/link"
code=$(grep '^hestia-link:' "$work/link")

step "the app gets its answer through both"
app_uses_service

step "and again after each of them has started anew"
quietly hestia restart --timeout 5
wait_for "$url/healthz"
app_uses_service
quietly home restart --timeout 5
app_uses_service

step "neither log holds anything of what was said"
{ hestia logs; home logs; } >"$work/log" 2>&1
[ -s "$work/log" ] || fail "the logs cannot be read"
if grep -qF -e "$marker" -e "$code" -e 'synthetic correct horse' "$work/log"; then fail "a log names it"; fi
