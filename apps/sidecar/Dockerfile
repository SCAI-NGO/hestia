# SPDX-License-Identifier: AGPL-3.0-only

# Everything is built on the machine at hand. For another architecture only Bun itself differs, so no step below the
# second FROM runs anything.
FROM --platform=$BUILDPLATFORM node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
RUN npm install -g pnpm@10.32.1
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/sidecar apps/sidecar
COPY apps/ui apps/ui
# Its tests use the relay, so pnpm wants to see it.
COPY apps/link apps/link
COPY apps/net apps/net
COPY packages/noise packages/noise
COPY packages/protocol packages/protocol
RUN pnpm --filter "hestia-sidecar-web..." install --frozen-lockfile && pnpm --filter hestia-sidecar-web build
RUN pnpm --filter hestia-sidecar deploy --prod --legacy /out \
	&& rm -rf /out/web && mkdir -p /out/web && cp -r apps/sidecar/web/dist /out/web/
# valibot names the TypeScript compiler as an optional peer, so pnpm brings it along: 100 MB nothing here runs.
RUN rm -rf /out/node_modules/.pnpm/typescript@* /out/node_modules/.pnpm/@typescript+* && find /out/node_modules -type l ! -exec test -e {} \; -delete
# What the pages are made of is no longer visible in them. Its manifests go along, for the image's list of components.
RUN pnpm --filter hestia-sidecar-web deploy --prod --legacy /pages \
	&& cd /pages && find node_modules -name package.json ! -path '*/node_modules/*typescript*/*' -exec cp --parents {} /out/web/ \;
RUN mkdir /data /bin-here && printf '#!/bin/sh\nexec bun /app/src/main.ts "$@"\n' > /bin-here/hestia-sidecar && chmod 755 /bin-here/hestia-sidecar

# The same Bun as mise.toml, pinned there with the reason.
FROM oven/bun:1.4.5-alpine@sha256:da816670775f4c2b4e990b6b1847cf5540dcdc721a42033dd331ce7a88ba6a3b
WORKDIR /app
COPY --from=build /out ./
COPY --from=build /bin-here/hestia-sidecar /usr/local/bin/hestia-sidecar
COPY --from=build --chown=bun:bun --chmod=700 /data /data
# Without HTTPS it answers to "localhost" only, whoever reaches the port. compose.yaml publishes it on this computer.
ENV NODE_ENV=production HESTIA_SIDECAR_DATA=/data HESTIA_SIDECAR_HTTP=0.0.0.0:7480
USER bun
VOLUME /data
EXPOSE 7443 7480
# Through the commands' own door, since the ports can be changed.
HEALTHCHECK --interval=60s --timeout=10s --start-period=30s --start-interval=2s CMD hestia-sidecar status >/dev/null || exit 1
CMD ["hestia-sidecar"]
