# SPDX-License-Identifier: AGPL-3.0-only

# An image of our own only so that a changed Caddyfile is a changed image: Compose then replaces the container on an
# update. It would not notice a change in a mounted file, nor in one given as a config.
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY Caddyfile /etc/caddy/Caddyfile
