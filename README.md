# Hestia

A small self-hosted server that keeps encrypted data for any web app, handles login, makes API calls that browsers block, and lets people reach services on their own computers at home. What an app encrypts before it sends it, Hestia cannot read. The client library, `hestia-client`, encrypts everything; an app that does without it has to do so itself.

> **Status: before the first release.** One person can claim a new server, sign in and let apps in. Apps keep encrypted records and files there, in step on all of the person's devices; an example app shows it with one note. Nobody outside the project has audited it (there are four audits of our own, [of the server and the library](docs/audits/2026-12-23-before-0.1.0-pre.1.md), [of the home link](docs/audits/2026-12-23-home-link.md), [of the server for several people](docs/audits/2026-12-23-people.md) and [of backups, limits and the link worker](docs/audits/2026-12-26-before-0.1.0-pre.2.md)), and a later version may not read today's data. **Made-up data only.**

Hestia is a project of Second Circuit AI. It is not related to the Hestia Control Panel.

**What the server still sees:** how many records each app keeps, how large they are, when they are written and how often each one changes. It can also withhold data, or hand out an older state; an app can notice that only on a device that has seen the newer one. In detail: [what the server sees](docs/plaintext-declaration.md), [against whom Hestia protects](docs/threat-model.md), and [how a client protects its data](docs/client-security.md).

## What it will do

- **Easy Mode:** one person, one server, no administration. **Pro Mode:** organisations, admins and quotas on the same code.
- **Encrypted records and files** for any app, each app in a domain of its own. The client library encrypts them and guards the key; the server never sees it. Apps merge.
- **A proxy** for APIs that refuse browsers. It necessarily sees the traffic it relays, API keys included; on a rented server, the hosting company could technically see it too.
- **A home link** to services on your own computers, end-to-end encrypted.

The approved design is [docs/hestia-v1-design.md](docs/hestia-v1-design.md), the decisions behind it are in [docs/adr/](docs/adr/README.md), and what comes next is in [docs/superpowers/plans/](docs/superpowers/plans/).

## Try it on your own computer

You need [Docker](https://docs.docker.com/get-started/get-docker/) with Compose 2.24.4 or newer (`docker compose version` tells you) and git.

1. Get Hestia and start it together with the example app. The first time this takes a few minutes, since it is built on your computer.

   ```sh
   git clone https://github.com/SCAI-NGO/hestia.git
   cd hestia
   docker compose --profile example up -d
   ```

2. Read the setup token. It proves that the server is yours. If there are several, the last one counts.

   ```sh
   docker compose logs core
   ```

3. Open <http://localhost:8080>, enter the token and choose a username and a password of at least 12 characters.
4. Open <http://localhost:5173>, the example app. Leave the server's address as it is and connect. Hestia asks whether you want to let the app in: allow it.
5. Choose a passphrase for your note. It is not the one of your account, and nobody can reset it.
6. Write something made up and save it. It is encrypted in your browser, so Hestia keeps what it cannot read. After a reload, unlock it, and the note is there again.
7. To see more, open <http://localhost:5174>, the playground: several devices, files, conflicts and every request that leaves the browser. [Its README](examples/playground/README.md) has a tour.

Both answer this computer only, not your network.

If port 8080 is taken, copy `.env.example` to `.env` and choose another with `HESTIA_LOCAL_PORT`. The example apps always need ports 5173 and 5174.

## On a server with a domain

You need a server with Docker as above, its ports 80 and 443 free and reachable, and a domain whose A record points to it. Leave out an AAAA record for now: Hestia would count everybody who comes over IPv6 as one person when it limits sign-in attempts.

```sh
git clone https://github.com/SCAI-NGO/hestia.git
cd hestia
cp .env.example .env
```

In `.env`, remove the `# ` in front of these two lines and put in your domain:

```sh
COMPOSE_FILE=compose.yaml:compose.server.yaml
HESTIA_PUBLIC_URL=https://hestia.example.org
```

Then start it and read the setup token:

```sh
docker compose up -d
docker compose logs core
```

Open your address, enter the token and choose a username and a password. The certificate comes by itself, usually within a minute; if it doesn't, `docker compose logs caddy` says why.

For a first note, start only the example app on your own computer, in a clone of its own, with `docker compose --profile example up -d example`. Open <http://localhost:5173> there and enter your server's address.

If one of the two lines is missing or wrong, Hestia does not open up without https: without the first it answers the server itself only, without the second it does not start.

## Behind a Traefik you already have

If [Traefik](https://traefik.io) 3.6 or newer already answers ports 80 and 443 on your server, take [`compose.traefik.yaml`](compose.traefik.yaml) instead. It is the only file you need, also for Komodo or Portainer, and it runs ready-made images, so nothing is built.

> **Until 0.1.0-pre.2 is out,** take this file from the tag [`v0.1.0-pre.1`](https://github.com/SCAI-NGO/hestia/tree/v0.1.0-pre.1), which goes with the images of that version. The file here needs `hestia-link` and `hestia-proxy` as well, and these exist only as `:master` so far. The images are public, for amd64 only.

1. Put the settings next to it, in a file `.env`:

   ```sh
   COMPOSE_FILE=compose.traefik.yaml
   HESTIA_HOST=hestia.example.org
   HESTIA_TRAEFIK_NETWORK=traefik            # the Docker network your Traefik is in
   HESTIA_TRAEFIK_CERTRESOLVER=letsencrypt   # the name of its certificate resolver
   ```

2. Start it with `docker compose up -d`, and read the setup token with `docker compose logs core`.

To update, `docker compose pull && docker compose up -d`; without the first, Docker keeps the image it has.

`HESTIA_IMAGE`, `HESTIA_LINK_IMAGE` and `HESTIA_PROXY_IMAGE` pin a version, best with its digest. A second Hestia on the same machine, for trying things out, takes the same file with its own project name, `HESTIA_HOST` and `HESTIA_ROUTER`.

**Three things are Traefik's own settings,** and this file cannot make them:

- **Time for uploads.** Traefik gives a request 60 seconds. A part of a file has 5 MiB, so an upload slower than about 0.7 Mbit/s would be cut off again and again. Give your entry point more: `--entryPoints.websecure.transport.respondingTimeouts.readTimeout=10m`.
- **TLS 1.3 only.** Traefik still accepts 1.2, whose recordings a quantum computer could open one day. Set `minVersion: VersionTLS13` in the [TLS options](https://doc.traefik.io/traefik/reference/routing-configuration/http/tls/tls-options/) of its dynamic configuration, if nothing else behind it needs 1.2.
- **Who is in the network.** Every container in Traefik's network can reach Hestia directly and choose the address its sign-in attempts are counted for. Let only containers in that you trust.

Traefik's access log leaves Hestia out, because it would hold addresses and query strings.

## Services at home

To let your apps use Ollama or an MCP server on your own computer, run a small program there: **[the program at home](docs/home-link.md)**. Hestia passes on what it cannot read.

## Calls to the internet

Many APIs do not answer a web page. Hestia can make such calls for an app, once you have allowed the address on your account page. **It sees what passes, keys included,** and keeps nothing of it. Whoever runs or hosts the server could look on. `HESTIA_PROXY=off` switches it off.

If the app is linked with your computer at home, that one can make the calls instead, and Hestia cannot read them. The app says for each call who makes it. While your computer is away, calls meant for it fail; Hestia does not take them over.

Neither calls an address inside its own network.

## Several people on one server

A family, a club or a small team can share one Hestia. Add `HESTIA_GROUP=on` to `.env` and start it again; the account there is becomes the first admin.

- **Inviting:** on "People", reachable from your account page, an admin makes a link with a QR code. One account comes of it, within 1, 7 or 30 days.
- **Everyone has a space of their own.** Nobody can read what others store, the admins and whoever runs the server included. Admins see names, roles and how much space each uses.
- **Suspending** shuts someone out at once and signs them out everywhere; reinstated, they find their data and connect their apps again. **Removing** lets them fetch what is theirs for 30 days, then deletes it.
- **A forgotten password:** an admin makes a new sign-in link. If that is you, make one on the server: `docker compose exec core bun src/cli.ts link <username>`. This works for a server with one person, too.

Before you invite anybody: an admin and the operator can still *delete or overwrite* what others store. [Calls to the internet](#calls-to-the-internet) pass this server readably; for a group, `HESTIA_PROXY=off` is the clean choice. And think about [how much each may store](#how-much-people-may-store).

## How much people may store

- **For everybody:** `HESTIA_SPACE_LIMIT_BYTES` in `.env`. Without it, there is no limit.
- **For one person:** an admin sets it on "People", in GB. It replaces the one for everybody, upwards too.
- **What counts:** the encrypted content, and beside it 512 bytes for each record and 4 KiB for each file. All apps of a person together.
- **When it is full,** nothing new can be stored. Reading, deleting, making something smaller and signing in go on, and keys can always be stored, so that nobody is stopped from adding a device.
- **The disk:** Hestia stops storing while 256 MiB are still free (`HESTIA_DISK_RESERVE_BYTES`), for the same reason. It can't know what else fills that disk.

Everyone sees on their page what each app has stored, and can **delete all of it**. That is also the way out for whoever has lost every device and the recovery key: the data is lost, but the app can begin anew. Admins see how much is free, and when the last backup was made.

## Back up and restore

**Hestia makes no backups by itself.** One command puts everything into one file, while the server goes on working:

```sh
docker compose exec -T core bun src/cli.ts backup > hestia-$(date +%F).tar
```

Do this regularly, before each update, and keep the file on another machine. What apps have stored is encrypted in it, but it also holds the names of the accounts, the records passwords are checked against and the key that signs accesses. So encrypt it, for example with [age](https://age-encryption.org): `… backup | age -r <your key> > hestia.tar.age`.

Whether a backup is whole, tried on the file itself (`verify` without the dash looks at the running server's data instead):

```sh
docker compose exec -T core bun src/cli.ts verify - < hestia-2026-12-24.tar
```

To bring it back, the server has to be stopped:

```sh
docker compose stop core
docker compose run --rm -T --no-deps core bun src/cli.ts restore < hestia-2026-12-24.tar
docker compose up -d
```

This is for a server without data, such as a new one. With `restore --replace` it also takes the place of what is there, damaged or not, which is put aside in the same volume; the command says where, and you delete it when all is well.

- **Everybody signs in again and connects their apps again.** A device that had been locked out after the backup does not get back in.
- **What a device still has comes back with it.** Apps that use `hestia-client` learn that the server was restored, and send what it has lost, if they are built for it.
- **The rest is as it was then:** passwords, admins, who was suspended, home links, allowed addresses. Look through them.

> **Don't copy the volume and put it back instead.** The databases are changed while you copy, and the server would not know that it is an older one: devices then miss changes without a word, and a device you had locked out is let in again.

## Languages and colours

Hestia's pages, and those of the program at home, speak English, German, French, Spanish, Italian, Ukrainian, Bulgarian, Japanese, Portuguese (Brazil), Korean, Chinese (Taiwan) and Swahili: the browser's language at first, another one at the foot of each page. The seventeen colour schemes are there, too. Each browser remembers its own choice; the server does not learn it. The translations were made by an AI and have not been read by native speakers yet: corrections are welcome.

## Stop, update, remove

Without the example app, leave out `--profile example`.

```sh
docker compose --profile example down                      # stop; the data stays
docker compose --profile example up -d                     # start again
git pull && docker compose --profile example up -d --build # update
```

**[Make a backup](#back-up-and-restore) before you update.** There is no way back to an older version without one.

The data is in the Docker volume `hestia_hestia-data`, not in this folder: the databases, the keys for signing in and what apps have stored. The certificates are in `hestia_caddy-data`. A second clone on the same machine uses the same data, and removing it from either removes it for both. The example app's key is in your browser only.

**This deletes the account and all data, and nothing brings them back:**

```sh
docker compose --profile example down --volumes --rmi all
```

After that you can delete the folder.

## Repository

| Folder | What | Licence |
|---|---|---|
| `apps/core` | The server: so far the account (`/auth/…`), connecting apps (`/.well-known/…`, `/oauth/…`), their records (`/api/v1/records/batch`, `/get` and `/changes`), files (`/api/v1/blobs`), a live signal when something changes (`/api/v1/events`), key envelopes (`/api/v1/envelopes`), how much is stored (`/api/v1/usage`), ending all other accesses (`/api/v1/connections/end-others`) and `GET /healthz`. Backups are in `src/cli.ts` | AGPL-3.0-only |
| `apps/core/web` | The server's own pages: set up, sign in and approve an app | AGPL-3.0-only |
| `apps/link` | The relay of the home link: passes on what it cannot read, and keeps nothing | AGPL-3.0-only |
| `apps/proxy` | Makes the calls that browsers block, to addresses the person has allowed (`/api/v1/proxy`), and keeps nothing | AGPL-3.0-only |
| `apps/net` | Where a proxy may go, and which headers it passes on; for Hestia's and the one at home | AGPL-3.0-only |
| `apps/sidecar` | The program at home: holds the line to Hestia, and lets in the apps you linked. Also makes calls to the internet for them. With pages of its own in `apps/sidecar/web` | AGPL-3.0-only |
| `apps/ui` | Colours, fonts, shapes, forms and languages that both sets of pages share | AGPL-3.0-only |
| `packages/protocol` | The list of service classes and the wire format, as far as it exists | Apache-2.0 |
| `packages/client` | The client library for web apps, `hestia-client`: signing in, the key, encrypted records and files ([how to use it](packages/client/README.md)) | Apache-2.0 |
| `packages/vault` | Encryption and the lock on the key, `hestia-vault`; works with any backend ([the format](packages/vault/README.md)) | Apache-2.0 |
| `packages/noise` | The encryption of the home link: [snow](https://github.com/mcginty/snow), a Noise library in Rust, as WebAssembly ([why and how](packages/noise/README.md)) | Apache-2.0 |
| `examples/notes` | An example app on an origin of its own: one note, encrypted, on several devices ([how it works](examples/notes/README.md)) | Apache-2.0 |
| `examples/playground` | The reference client: everything the client library offers, to try out and to read ([how it works](examples/playground/README.md)) | Apache-2.0 |
| `compose.yaml`, `compose.server.yaml`, `caddy` | Starting it all: Hestia behind [Caddy](https://caddyserver.com), which does https | AGPL-3.0-only |
| `compose.traefik.yaml` | Hestia behind a Traefik that runs already | AGPL-3.0-only |
| `e2e` | Browser tests of the whole way, from setting up to a saved note, and to a service at home | AGPL-3.0-only |
| `tools/probe` | A command line tool that checks a running Hestia and measures it ([how to use it](tools/probe/README.md)) | AGPL-3.0-only |
| `tools`, the rest | Checks for the build | AGPL-3.0-only |
| `spikes` | Throwaway experiments, not product code; results in [docs/spikes/](docs/spikes/) | Apache-2.0 |
| `docs` | Design, decisions, spike results, plans | |

## Development

You need [Bun](https://bun.sh) 1.4.5 exactly, Node 26 and pnpm 10.32.1; [mise](https://mise.jdx.dev) installs all three from `mise.toml`.

```sh
pnpm install
pnpm check                       # lint, licences, types, builds and tests
pnpm e2e                         # the whole way in three browsers; see below
pnpm build                       # the pages into apps/core/web/dist and apps/sidecar/web/dist, the example into examples/notes/dist
HESTIA_PUBLIC_URL=http://localhost:8080 HESTIA_DATA_DIR="$PWD/data" pnpm --filter hestia-core start
```

The server prints a **setup token** when it starts, until someone has created the account with it. Each start makes a new one. Open `http://localhost:8080` and enter it there. Without a build the server still runs, but answers its pages with an error.

To see an app use it, run `pnpm --filter notes-example dev` beside it and open `http://localhost:5173`, or `pnpm --filter playground-example dev` and `http://localhost:5174`.

`pnpm e2e` builds everything and walks the whole way in Chromium, Firefox and WebKit, each test with a server of its own. It is not part of `pnpm check`, since it needs [Playwright's](https://playwright.dev) browsers. Get them once with `pnpm --filter hestia-e2e exec playwright install --with-deps` (`--with-deps` is for Linux and asks for root). `HESTIA_E2E_CHROMIUM` takes the path of a Chromium you have already, and `pnpm e2e --project chromium` runs that one alone.

`tools/compose-check.sh` starts the whole stack in Docker, beside one that is already running, and checks it: the pages, the account over a restart, the limits, an upload that pauses, and that no request ends up in the log.

`pnpm probe all --throwaway` starts an empty Hestia, tries every function, measures how fast they are and removes it again, in about a minute and without Docker or a browser. The same tool works against your own server: see [tools/probe](tools/probe/README.md).

`tools/traefik-check.sh` does the same for `compose.traefik.yaml`, behind a Traefik of its own; it takes the images `hestia-core`, `hestia-link` and `hestia-proxy` as they are.

`tools/sidecar-check.sh` starts Hestia and the program at home, and lets an app use a service through both. It takes their images as they are, `hestia-sidecar` too ([how to build it](docs/home-link.md#from-source)).

`tools/package-check.sh` packs the client library into one file, `packages/client/dist/hestia-client-….tgz`, and uses it in an empty project. An app in another repository can install that file: `pnpm add ./hestia-client-0.1.0-source.tgz`.

CI runs all six on every pull request that changes code.

**What is tested, and what is not.** In all three browsers: setting up, signing in, allowing and declining an app, saving and loading over a reload and over a restart of the server, several tabs at once, two devices with a code, signing the others out and coming back with the recovery key, two apps on one domain and on different ones, and that neither note nor password reaches the server. The home link, with the official libraries of OpenAI, Ollama and MCP against made-up services, and that Hestia sees nothing of what they say. Both ways of the proxy, with a made-up internet. Passkeys only in Chromium, with a simulated one. Not tested:

- **Real passkeys,** on a phone, a security key or in a password manager. Whether one can protect a key differs; the app says so when it cannot.

- **Safari, and any phone or tablet.** WebKit on Linux is close to Safari, but it is not Safari.
- **The browsers against the stack in Docker, or over https.** They talk to the server directly, on `http://localhost`; `compose-check.sh` tries Caddy without a browser.
- **A real server with a domain and its certificate,** with Caddy or with Traefik.
- **A call by either proxy to a real address on the internet.** The tests have only made-up ones; the check of certificates and of addresses is tested apart from that.
- **Password managers and screen readers.**
- **A backup of many gigabytes.** The largest one so far had 734 MB. And a disk that is really full: the tests only pretend, it was tried once by hand.
- **The translations,** beyond being complete.

## Configuration

With Docker Compose the settings go into a file `.env`; [`.env.example`](.env.example) has all of them. After a change: `docker compose up -d`.

| Setting | Meaning | Default |
|---|---|---|
| `COMPOSE_FILE` | `compose.yaml:compose.server.yaml` on a server with a domain: ports 80 and 443 instead of one for this computer only | `compose.yaml` |
| `HESTIA_PUBLIC_URL` | The address people open. On a server `https://` and the domain. | `http://localhost:` and the port |
| `HESTIA_LOCAL_PORT` | The port on your own computer | `8080` |
| `HESTIA_HOST` | Behind Traefik, instead of `HESTIA_PUBLIC_URL`: the domain alone | none, required there |
| `HESTIA_IMAGE`, `HESTIA_LINK_IMAGE`, `HESTIA_PROXY_IMAGE` | Behind Traefik: which images run. Keep all at the same version | `ghcr.io/scai-ngo/hestia-core:prerelease`, `…/hestia-link:prerelease`, `…/hestia-proxy:prerelease` |
| `HESTIA_TRAEFIK_NETWORK`, `HESTIA_TRAEFIK_ENTRYPOINT`, `HESTIA_TRAEFIK_CERTRESOLVER` | What they are called in your Traefik | `traefik`, `websecure`, `letsencrypt` |
| `HESTIA_ROUTER` | The name of this Hestia in Traefik; a second one needs another | `hestia` |
| `HESTIA_BRAND_NAME` | The name people see | `Hestia` |
| `HESTIA_METRICS_PORT` | With `compose.metrics.yaml`: the port for [metrics](#metrics) on this computer | `9464` |
| `HESTIA_MAX_BLOB_BYTES` | The largest file an app may store, in bytes | `1073741824` (1 GiB) |
| `HESTIA_SPACE_LIMIT_BYTES` | [How much each person may store](#how-much-people-may-store), in bytes | none, no limit |
| `HESTIA_DISK_RESERVE_BYTES` | How much stays free on the disk, in bytes; `0` switches this off | `268435456` (256 MiB) |
| `HESTIA_HOME_LINK` | `off` if nobody shall reach their own computers through this server | `on` |
| `HESTIA_PROXY` | `off` if this server shall make no calls for apps | `on` |
| `HESTIA_GROUP` | `on` if [several people](#several-people-on-one-server) share this server | `off` |
| `HESTIA_APP_URL` | The address of an app, for a link on Hestia's page | none |

The server itself, started without Compose, reads these. Compose sets all but the name for you.

| Variable | Meaning | Default |
|---|---|---|
| `HESTIA_PUBLIC_URL` | The address people open: scheme, host and port. `https`, or `http` for `localhost` and `127.0.0.1` only, in small letters and without a slash at the end. Requests that change something are accepted only from pages at this address. | none, **required** |
| `HESTIA_DATA_DIR` | Where the databases and the apps' files live. The databases hold the server's login keys: losing them makes every password useless. They also hold the key that signs access tokens, so keep copies private. | `/data` |
| `HESTIA_PORT` | The port to listen on | `8080` |
| `HESTIA_BRAND_NAME` | The name people see | `Hestia` |
| `HESTIA_MAX_BLOB_BYTES` | The largest file an app may store, in bytes | `1073741824` (1 GiB) |
| `HESTIA_SPACE_LIMIT_BYTES` | How much each person may store, in bytes, unless an admin says otherwise | none, no limit |
| `HESTIA_DISK_RESERVE_BYTES` | How much stays free on the disk that holds `HESTIA_DATA_DIR`; `0` switches this off | `268435456` (256 MiB) |
| `HESTIA_HOME_LINK` | `off` leaves out everything for home links | `on` |
| `HESTIA_PROXY` | `off` leaves out everything for the proxy, `apps/proxy`, a program of its own | `on` |
| `HESTIA_GROUP` | `on` brings invitations and a page about people for admins | `off` |
| `HESTIA_APP_URL` | The address of an app, `http` or `https`, for a link on the account page | none |
| `HESTIA_HTTPS_ONLY` | `true` refuses an `http` address for `localhost` too, as `compose.server.yaml` has it | `false` |
| `HESTIA_BEHIND_PROXY` | `true` behind a reverse proxy: attempts are then counted by the last address in `X-Forwarded-For`. Without a proxy leave it off, or anyone can choose their address. | `false` |
| `HESTIA_METRICS_LISTEN` | Address and port to answer with [metrics](#metrics) at, such as `127.0.0.1:9464`. There is no password: keep it off the network. | none, metrics are off |

### Metrics

Hestia can tell [Prometheus](https://prometheus.io) how it is doing: how often each endpoint was asked, how long it took, and what the process uses. This is off by default. The numbers name no person, app or address, but have no password, so they are on a port of their own that only the computer Hestia runs on can reach. Add `compose.metrics.yaml` to `COMPOSE_FILE` (see [`.env.example`](.env.example)), then:

```sh
docker compose up -d
curl http://127.0.0.1:9464/metrics
```

A Prometheus in a container cannot reach that address. Let it join Hestia's network, `hestia_default`, and read `core:9464`.

```yaml
scrape_configs:
  - job_name: hestia
    static_configs:
      - targets: ["core:9464"] # or 127.0.0.1:9464 for a Prometheus outside Docker
```

Requests per second, and the time that 95 % of them stay under, by endpoint:

```promql
sum by (route) (rate(hestia_http_request_duration_seconds_count[1m]))
histogram_quantile(0.95, sum by (le, route) (rate(hestia_http_request_duration_seconds_bucket[1m])))
```

## Versions

`version.txt` names the version being built. Until 1.0.0, pull requests go to `master`; from then on `master` holds released code only ([ADR 0015](docs/adr/0015-versions-and-branches-as-in-kumbukumbu.md)). Every pull request that changes code builds the image and starts the stack with it. Images are published only once the repository's variable `PUBLISH_IMAGES` is `true`: `:prerelease` follows the highest version of all, `:latest` the highest stable one.

To release, merge a pull request into `master` that sets `version.txt` and gives that version's entry in `CHANGELOG.md` its date: `## 0.1.0 (2026-12-30)`. For a pre-release, setting `version.txt` to `0.1.0-pre.2` is enough. The tag is then set and the images are built by themselves ([ADR 0060](docs/adr/0060-merging-a-release-sets-its-tag.md)). If the build fails, start "Docker Build & Push" again on that tag, under Actions.

A published image is signed by the workflow that built it, and so is the list of its components (SPDX). With [cosign](https://docs.sigstore.dev/cosign/) 3:

```sh
image=ghcr.io/scai-ngo/hestia-core:0.1.0-pre.1
from='--certificate-identity-regexp ^https://github.com/SCAI-NGO/hestia/ --certificate-oidc-issuer https://token.actions.githubusercontent.com'
cosign verify $from $image
cosign verify-attestation --type spdxjson $from $image | jq -r .payload | base64 -d | jq .predicate
```

The list names everything in the image but Bun itself, whose version is in the [`Dockerfile`](apps/core/Dockerfile).

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).
