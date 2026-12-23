# SPDX-License-Identifier: AGPL-3.0-only
FROM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
RUN npm install -g pnpm@10.32.1
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/core apps/core
COPY packages packages
RUN pnpm --filter "hestia-web..." install --frozen-lockfile && pnpm --filter hestia-web build
# Of the pages, only what was built belongs into the image.
RUN pnpm --filter hestia-core deploy --prod --legacy /out \
	&& rm -rf /out/web && mkdir /out/web && cp -r apps/core/web/dist /out/web/

# The same Bun as mise.toml, pinned there with the reason.
FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b
WORKDIR /app
COPY --from=build /out ./
# Named by a release; empty, the server calls itself what version.txt says, with "-source" behind it.
COPY version.txt /version.txt
ARG VERSION=
ENV HESTIA_VERSION=$VERSION NODE_ENV=production
# A volume mounted here takes over this owner, so the server can write to it without being root.
RUN mkdir -m 700 /data && chown bun:bun /data
USER bun
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --start-interval=1s \
	CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["bun", "src/main.ts"]
