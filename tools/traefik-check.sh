#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

# Starts compose.traefik.yaml behind a throwaway Traefik and checks what differs from Caddy (compose-check.sh does the
# rest). It takes the images hestia-core, hestia-link and hestia-proxy as they are.
#
# Not checked: a real certificate. This Traefik makes one of its own.
set -euo pipefail
cd "$(dirname "$0")/.."
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME
unset HESTIA_HOME_LINK HESTIA_PROXY HESTIA_IMAGE HESTIA_BRAND_NAME HESTIA_TRAEFIK_ENTRYPOINT HESTIA_TRAEFIK_CERTRESOLVER

project="hestia-traefik-check-$$"
work=$(mktemp -d)
export HESTIA_HOST=localhost HESTIA_IMAGE=hestia-core HESTIA_LINK_IMAGE=hestia-link HESTIA_PROXY_IMAGE=hestia-proxy HESTIA_ROUTER=$project HESTIA_TRAEFIK_NETWORK=$project
compose() { docker compose -p "$project" --env-file /dev/null -f compose.traefik.yaml "$@"; }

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
    { docker logs --tail 30 "$project" 2>&1; compose logs --tail 20 2>&1; } | sed -E 's/(Setup token: ).*/\1(hidden)/' >&2 || true
  fi
  docker rm -f "$project" >/dev/null 2>&1 || true
  compose down --volumes --timeout 5 >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null 2>&1 || true
  rm -rf "$work"
  if [ "$result" -eq 0 ]; then echo "Everything passed."; fi
  exit "$result"
}
trap clean_up EXIT
trap 'exit 130' INT TERM

docker network create "$project" >/dev/null
# Its access log is on, to see that ours stays out of it. It sees the containers of this check only.
docker run -d --name "$project" --network "$project" -v /var/run/docker.sock:/var/run/docker.sock:ro \
  traefik:v3.8@sha256:1b619d8d1a5b81c0669c88bb131d09e8fbf578f5105e6d4bc516121ef7db0a09 --providers.docker --providers.docker.exposedByDefault=false \
  --providers.docker.constraints="Label(\`com.docker.compose.project\`,\`$project\`)" \
  --entryPoints.websecure.address=:443 --accesslog=true --log.level=INFO >/dev/null

# A browser's side, run where Traefik answers at the address people use. The certificate is not what is tried here.
in_browser() {
  docker run --rm --network "container:$project" -e NODE_TLS_REJECT_UNAUTHORIZED=0 -e NODE_NO_WARNINGS=1 \
    -v "$PWD/apps/core/src/compose-check.ts:/app/src/compose-check.ts:ro" \
    hestia-core bun src/compose-check.ts "$1" https://localhost "${2:-}" || fail "$1"
}
get() { docker run --rm --network "container:$project" hestia-core sh -c "wget -q --no-check-certificate -S -O /dev/null $* 2>&1" || true; }

step "it starts behind Traefik and answers there"
compose up -d --pull never >"$work/up" 2>&1 || { cat "$work/up" >&2; fail "docker compose up"; }
for _ in $(seq 40); do
  get https://localhost/ >"$work/answer"
  if grep -q ' 200 ' "$work/answer"; then break; fi
  sleep 1
done
grep -q ' 200 ' "$work/answer" || fail "no answer: $(cat "$work/answer")"

step "core, link and proxy have no port on this machine"
for name in core link proxy; do [ -z "$(docker port "$(compose ps -q "$name")")" ] || fail "$name is published"; done

step "someone creates the account, and an app sends a file's largest part"
compose logs --no-log-prefix core >"$work/log"
in_browser setUp "$(sed -n 's/^Setup token: //p' "$work/log")"
in_browser sendPart

step "an app is told when it sends too much, and may pause while it sends"
in_browser sendTooMuch
in_browser pauseWhileSending

step "an app hears of a change within two seconds"
in_browser hearOfChange

step "an app and a computer at home reach each other through the relay"
in_browser reachHome

step "the proxy goes where the person allows it, takes large requests, and never into this machine's own network"
in_browser callThroughProxy

step "a forged X-Forwarded-For does not lift the limit on attempts"
in_browser forgeAddresses

step "Traefik's access log names none of it"
docker logs "$project" >"$work/log" 2>&1
if grep -qE '/healthz|/oauth/|/api/v1|/auth/' "$work/log"; then fail "Traefik wrote down a request"; fi

step "it asks for the domain"
if (unset HESTIA_HOST; compose config >/dev/null 2>&1); then fail "it starts without HESTIA_HOST"; fi
