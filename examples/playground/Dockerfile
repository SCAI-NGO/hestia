# SPDX-License-Identifier: Apache-2.0
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
RUN npm install -g pnpm@10.32.1
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages packages
COPY examples/playground examples/playground
RUN pnpm --filter "playground-example..." install --frozen-lockfile && pnpm --filter playground-example build

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY examples/playground/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/examples/playground/dist /srv
EXPOSE 5174
