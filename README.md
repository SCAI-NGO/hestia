# Hestia

A small self-hosted server that keeps encrypted data for any web app, handles login, relays API calls that browsers block, and lets people reach services on their own computers at home. It cannot read what it stores.

> **Status: before the first release.** One person can claim a new server, sign in and let apps in, all in the browser. An app gets its tokens through OAuth and can write and read its records, for which there is a client library and an example app that encrypts one note. **No real data:** the security audit comes first.

Hestia is a project of Second Circuit AI. It is not related to the Hestia Control Panel.

## What it will do

- **Easy Mode:** one person, one server, no administration. **Pro Mode:** organisations, admins and quotas on the same code.
- **Encrypted records and files** for any app, each app in a domain of its own. The app encrypts, merges and adds devices; Hestia never sees a key.
- **A proxy** for APIs that refuse browsers. It necessarily sees the traffic it relays, API keys included; on a rented server, the hosting company could technically see it too.
- **A home link** to services on your own computers, end-to-end encrypted.

The approved design is [docs/hestia-v1-design.md](docs/hestia-v1-design.md), the decisions behind it are in [docs/adr/](docs/adr/README.md), and what comes next is in [docs/superpowers/plans/](docs/superpowers/plans/).

## Repository

| Folder | What | Licence |
|---|---|---|
| `apps/core` | The server: so far the account (`/auth/…`), connecting apps (`/.well-known/…`, `/oauth/…`), their records (`/api/v1/records/batch` and `/get`) and `GET /healthz` | AGPL-3.0-only |
| `apps/core/web` | The server's own pages: set up, sign in and approve an app | AGPL-3.0-only |
| `packages/protocol` | The list of service classes and the wire format, as far as it exists | Apache-2.0 |
| `packages/client` | The client library for web apps, `hestia-client`: signing in and records so far ([how to use it](packages/client/README.md)) | Apache-2.0 |
| `examples/notes` | An example app on an origin of its own: one note, encrypted in the browser ([how it works](examples/notes/README.md)) | Apache-2.0 |
| `tools` | Checks for the build | AGPL-3.0-only |
| `spikes` | Throwaway experiments, not product code; results in [docs/spikes/](docs/spikes/) | Apache-2.0 |
| `docs` | Design, decisions, spike results, plans | |

The proxy, the link and the sidecar get their folders when their first code is written.

## Development

You need [Bun](https://bun.sh) 1.4.5 exactly, Node 26 and pnpm 10.32.1; [mise](https://mise.jdx.dev) installs all three from `mise.toml`.

```sh
pnpm install
pnpm check                       # lint, licences, types, builds and tests: what CI runs
pnpm build                       # the server's pages into apps/core/web/dist, the example into examples/notes/dist
HESTIA_PUBLIC_URL=http://localhost:8080 HESTIA_DATA_DIR="$PWD/data" pnpm --filter hestia-core start
```

The server prints a **setup token** when it starts, until someone has created the account with it. Each start makes a new one. Open `http://localhost:8080` and enter it there. Without a build the server still runs, but answers its pages with an error.

To see an app use it, run `pnpm --filter notes-example dev` beside it and open `http://localhost:5173`.

The image, for now without the pages:

```sh
docker build -f apps/core/Dockerfile -t hestia-core .
docker run -p 127.0.0.1:8080:8080 -v hestia-data:/data -e HESTIA_PUBLIC_URL=http://localhost:8080 hestia-core
```

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `HESTIA_PUBLIC_URL` | The address people open: scheme, host and port. `https`, or `http` for `localhost` and `127.0.0.1` only. Requests that change something are accepted only from pages at this address. | none, **required** |
| `HESTIA_DATA_DIR` | Where the databases live. They hold the server's login keys: losing them makes every password useless. They also hold the key that signs access tokens, so keep copies private. | `/data` |
| `HESTIA_PORT` | The port to listen on | `8080` |
| `HESTIA_BRAND_NAME` | The name people see | `Hestia` |
| `HESTIA_BEHIND_PROXY` | `true` behind a reverse proxy: attempts are then counted by the last address in `X-Forwarded-For`. Without a proxy leave it off, or anyone can choose their address. | `false` |

## Versions

`version.txt` names the version being built. Until 1.0.0, pull requests go to `master`; from then on `master` holds released code only ([ADR 0015](docs/adr/0015-versions-and-branches-as-in-kumbukumbu.md)). Every pull request that changes code builds and starts the image. Ready-made images are not published.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
