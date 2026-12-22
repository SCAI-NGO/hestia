# Hestia

A small self-hosted server that keeps encrypted data for any web app, handles login, relays API calls that browsers block, and lets people reach services on their own computers at home. It cannot read what it stores.

> **Status: before the first release.** There is a repository skeleton with a health check, and nothing else to use yet. **No real data:** the security audit comes first.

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
| `apps/core` | The server: so far only `GET /healthz` | AGPL-3.0-only |
| `packages/protocol` | The list of service classes, later the wire format | Apache-2.0 |
| `tools` | Checks for the build | AGPL-3.0-only |
| `spikes` | Throwaway experiments, not product code; results in [docs/spikes/](docs/spikes/) | Apache-2.0 |
| `docs` | Design, decisions, spike results, plans | |

The proxy, the link, the sidecar and the client SDK get their folders when their first code is written.

## Development

You need [Bun](https://bun.sh) 1.4.5 exactly, Node 26 and pnpm 10.32.1; [mise](https://mise.jdx.dev) installs all three from `mise.toml`.

```sh
pnpm install
pnpm check                       # lint, licences, types and tests: what CI runs
pnpm --filter hestia-core start  # http://localhost:8080/healthz
```

The image:

```sh
docker build -f apps/core/Dockerfile -t hestia-core .
```

## Versions

`version.txt` names the version being built. Until 1.0.0, pull requests go to `master`; from then on `master` holds released code only ([ADR 0015](docs/adr/0015-versions-and-branches-as-in-kumbukumbu.md)). Every pull request that changes code builds and starts the image. Ready-made images are not published.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
