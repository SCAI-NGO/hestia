#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only

# Starts the whole stack as the README does, in a project of its own on free ports, and checks what people rely on.
#
#   tools/compose-check.sh              builds the images first
#   tools/compose-check.sh --no-build   takes hestia-core, hestia-link, hestia-proxy, hestia-caddy and the two example images as they are
#
# The server must name VERSION, or what a build from source calls itself.
set -euo pipefail
cd "$(dirname "$0")/.."

build=--build
if [ "${1:-}" = --no-build ]; then build=--no-build; fi

# Settings of whoever runs this must not change what is checked; .env is left out below.
unset COMPOSE_FILE COMPOSE_PROFILES COMPOSE_PROJECT_NAME
unset HESTIA_SPACE_LIMIT_BYTES HESTIA_DISK_RESERVE_BYTES
unset HESTIA_PUBLIC_URL HESTIA_LOCAL_PORT HESTIA_BRAND_NAME HESTIA_HOME_LINK HESTIA_PROXY

free_port() {
  local port
  while port=$((RANDOM % 20000 + 20000)); do
    if ! (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then echo "$port" && return; fi
  done
}

work=$(mktemp -d)
project="hestia-check-$$"
port=$(free_port)
example_port=$(free_port)
playground_port=$(free_port)
url="http://localhost:$port"
version=${VERSION:-$(tr -d '[:space:]' < version.txt)-source}
export HESTIA_LOCAL_PORT=$port

# The examples' ports are fixed, since an app's address is its identity; only this check moves them. And it changes Caddy's
# image, so it takes a copy with a name of its own.
cp -r caddy "$work/caddy"
if [ "$build" = --no-build ]; then docker tag hestia-caddy "$project-caddy"; fi
cat > "$work/check.yaml" <<YAML
services:
  caddy:
    image: $project-caddy
    build: $work/caddy
  example:
    ports: !override ["127.0.0.1:$example_port:5173"]
  playground:
    ports: !override ["127.0.0.1:$playground_port:5174"]
YAML

compose() {
  docker compose -p "$project" --env-file /dev/null -f compose.yaml -f "$work/check.yaml" --profile example "$@"
}

step() { echo "- $*"; }
fail() {
  echo "FAILED: $*" >&2
  exit 1
}

clean_up() {
  local result=$?
  trap - EXIT
  if [ "$result" -ne 0 ]; then
    echo "The check failed. The end of the log:" >&2
    compose logs --tail 40 2>&1 | sed -E 's/(Setup token: ).*/\1(hidden)/' >&2 || true
  fi
  docker rm -f "$project-stand-in" >/dev/null 2>&1 || true
  compose down --volumes --timeout 5 >"$work/down.log" 2>&1 || { cat "$work/down.log" >&2; result=1; }
  docker rmi "$project-caddy" "$project-caddy:first" >/dev/null 2>&1 || true
  rm -rf "$work"
  if [ "$result" -eq 0 ]; then echo "Everything passed."; fi
  exit "$result"
}
trap clean_up EXIT
trap 'exit 130' INT TERM

up() { compose up -d "$@" >"$work/up.log" 2>&1 || { cat "$work/up.log" >&2; fail "docker compose up"; }; }

# Caddy starts once core is healthy and needs a moment to listen.
wait_for() {
  for _ in $(seq 30); do
    if curl -fsS -o "$work/answer" "$1" 2>/dev/null; then return; fi
    sleep 1
  done
  fail "$1 does not answer"
}

# expect_page <address> <what its Content-Security-Policy must hold>
expect_page() {
  local status
  status=$(curl -sS -D "$work/headers" -o "$work/answer" -w '%{http_code}' "$1")
  [ "$status" = 200 ] || fail "$1 answers $status"
  grep -qi '<div id="root">' "$work/answer" || fail "$1 is not one of our pages"
  [ "$(grep -ci '^content-security-policy:' "$work/headers")" = 1 ] || fail "$1 needs exactly one policy"
  grep -i '^content-security-policy:' "$work/headers" | grep -qF "$2" || fail "$1 lacks $2"
}

# Into a file first: a log that cannot be read must not pass for one with nothing in it.
read_log() { compose logs --no-log-prefix "$@" >"$work/log" || fail "the log cannot be read"; }
count_setup_tokens() { grep -c '^Setup token: ' "$work/log" || true; }

# A browser's side, run in Caddy's network, where the server has the address people use.
in_browser() {
  docker run --rm --network "container:$(compose ps -q caddy)" \
    -v "$PWD/apps/core/src/compose-check.ts:/app/src/compose-check.ts:ro" \
    hestia-core bun src/compose-check.ts "$1" "$url" "${2:-}" || fail "$1"
}

step "the stack starts at $url"
up "$build"
wait_for "$url/healthz"
grep -qF "\"version\":\"$version\"" "$work/answer" || fail "not version $version: $(cat "$work/answer")"

step "the log shows one setup token"
read_log core
[ "$(count_setup_tokens)" = 1 ] || fail "expected one line 'Setup token: …', got $(count_setup_tokens)"
token=$(sed -n 's/^Setup token: //p' "$work/log")

step "the pages of Hestia and of the example apps answer, with their security policy"
expect_page "$url/" "default-src 'none'"
expect_page "$url/setup" "default-src 'none'"
for example in "5173 $example_port" "5174 $playground_port"; do
  read -r own moved <<< "$example"
  status=$(curl -sS -D "$work/headers" -H "Host: localhost:$own" -o "$work/answer" -w '%{http_code}' "http://localhost:$moved/")
  [ "$status" = 200 ] || fail "the example app of port $own answers $status"
  grep -qi "^content-security-policy: frame-ancestors 'none'" "$work/headers" || fail "the example app of port $own can be framed"
done

step "large answers are compressed, other addresses lead to the right one"
script=$(curl -fsS "$url/" | grep -o '/assets/[^"]*\.js' | head -1)
curl -fsS -H 'Accept-Encoding: zstd' -D "$work/headers" -o "$work/answer" "$url$script"
grep -qi '^content-encoding: zstd' "$work/headers" || fail "$script is not compressed"
curl -sS -o "$work/answer" -w '%{redirect_url}' "http://127.0.0.1:$port/setup" | grep -q "^$url" || fail "127.0.0.1 does not lead to $url"

step "core has no port on this machine, is no root, and cannot write outside its data"
core=$(compose ps -q core)
[ -z "$(docker port "$core")" ] || fail "core is published: $(docker port "$core")"
[ "$(compose exec -T core id -u)" != 0 ] || fail "core runs as root"
if compose exec -T core sh -c 'echo x > /app/x' 2>/dev/null; then fail "core can change its own code"; fi

for name in link proxy; do
  container=$(compose ps -q "$name")
  [ -z "$(docker port "$container")" ] || fail "$name is published: $(docker port "$container")"
  [ "$(compose exec -T "$name" id -u)" != 0 ] || fail "$name runs as root"
done

step "the data is readable for the server's user only"
[ "$(compose exec -T core stat -c %a /data)" = 700 ] || fail "/data is open to others"
open=$(compose exec -T core find /data -perm /077)
[ -z "$open" ] || fail "open to others: $open"

step "someone creates the account"
in_browser setUp "$token"

step "the account outlives the containers, and a volume with open permissions is closed again"
compose exec -T core chmod 755 /data
compose down --timeout 20 >"$work/down.log" 2>&1 || { cat "$work/down.log" >&2; fail "docker compose down"; }
up --no-build
wait_for "$url/healthz"
[ "$(compose exec -T core stat -c %a /data)" = 700 ] || fail "/data stayed open to others"
read_log core
[ "$(count_setup_tokens)" = 0 ] || fail "a claimed server still offers a setup token"
in_browser signIn

step "a backup is made beside the running server, is whole, and brings a stopped one back"
cli() { compose run --rm -T --no-deps core bun src/cli.ts "$@"; }
compose exec -T core bun src/cli.ts backup >"$work/backup.tar" 2>"$work/answer" || fail "backup: $(cat "$work/answer")"
cli verify - <"$work/backup.tar" >"$work/answer" 2>&1 || fail "the backup is not whole: $(cat "$work/answer")"
if cli restore --replace <"$work/backup.tar" >"$work/answer" 2>&1; then fail "restore takes a running server's data"; fi
compose stop core >/dev/null 2>&1
cli restore --replace <"$work/backup.tar" >"$work/answer" 2>&1 || fail "restore: $(cat "$work/answer")"
up --no-build
wait_for "$url/healthz"
in_browser signIn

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
# This machine is another client than the one just refused. If core counted Caddy's address, it would be refused too.
status=$(curl -sS -o "$work/answer" -w '%{http_code}' -H "Origin: $url" -d '{}' "$url/auth/login/start")
[ "$status" = 400 ] || fail "one client's attempts count for another: $status"

step "a failed request leaves neither its address nor its query string in the log"
compose stop core >/dev/null 2>&1
status=$(curl -sS -o "$work/answer" -w '%{http_code}' "$url/oauth/authorize?state=never-in-the-log")
[ "$status" = 502 ] || fail "expected 502 without core, got $status"
read_log
if grep -qE 'never-in-the-log|/oauth/authorize' "$work/log"; then fail "the log names a request"; fi

# Core has limits of its own. Something that takes everything shows that Caddy's holds.
step "Caddy lets 8 MiB through and nothing above, with the length announced and without"
docker run -d --rm --name "$project-stand-in" --network "${project}_default" --network-alias core hestia-core \
  bun -e 'Bun.serve({ port: 8080, fetch: async (r) => new Response(`${(await r.blob()).size}`) })' >/dev/null
wait_for "$url/"
head -c $((8 * 1024 * 1024)) /dev/zero > "$work/largest"
{ cat "$work/largest"; echo; } > "$work/too-large"
expect_status() {
  local status
  status=$(curl -sS -o "$work/answer" -w '%{http_code}' --data-binary "@$2" "${@:3}" "$url/")
  [ "$status" = "$1" ] || fail "$(basename "$2"): expected $1, got $status"
}
expect_status 200 "$work/largest"
expect_status 413 "$work/too-large"
expect_status 413 "$work/too-large" -H 'Transfer-Encoding: chunked'

step "a changed Caddyfile takes effect with the README's update command"
sed -i.bak 's/^\tencode @hestia zstd gzip$/&\n\theader X-Changed yes/' "$work/caddy/Caddyfile"
docker rm -f "$project-stand-in" >/dev/null
# The new image takes the name of the first, which would stay behind without one.
docker tag "$project-caddy" "$project-caddy:first"
if [ "$build" = --build ]; then up --build; else compose build caddy >"$work/build.log" 2>&1 || { cat "$work/build.log" >&2; fail "building caddy"; }; up --no-build; fi
wait_for "$url/healthz"
curl -sS -D "$work/headers" -o "$work/answer" "$url/healthz"
grep -qi '^x-changed: yes' "$work/headers" || fail "Caddy still runs with the old Caddyfile"

step "on a server, only 80 and 443 are published, and an address is required"
server() { docker compose --env-file /dev/null -f compose.yaml -f compose.server.yaml config "$@"; }
published=$(HESTIA_PUBLIC_URL=https://hestia.example.org server | grep 'published:' | tr -dc '0-9\n' | sort -u | xargs)
[ "$published" = "443 80" ] || fail "published: $published"
if server >/dev/null 2>&1; then fail "a server starts without HESTIA_PUBLIC_URL"; fi
# The settings as Compose passes them on, given to core itself.
https_only=$(HESTIA_PUBLIC_URL=http://localhost server | sed -n 's/.*HESTIA_HTTPS_ONLY: "\(.*\)"/\1/p')
# A server that does start would run for ever: the time limit is inside the container, so that this ends the server too.
if docker run --rm -e HESTIA_PUBLIC_URL=http://localhost -e HESTIA_HTTPS_ONLY="$https_only" hestia-core \
  timeout 20 bun src/main.ts >"$work/log" 2>&1; then fail "a server starts without https"; fi
grep -q 'must start with https://' "$work/log" || fail "a server without https does not say what is wrong"

step "metrics are published for this machine only"
published=$(docker compose --env-file /dev/null -f compose.yaml -f compose.metrics.yaml config --format json |
  tr -d ' \n' | grep -o '"host_ip":"[^"]*","target":9464')
[ "$published" = '"host_ip":"127.0.0.1","target":9464' ] || fail "metrics are published at: $published"
