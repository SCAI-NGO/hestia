# hestia-probe

Signs in to a running Hestia, tries every function and measures how fast they are. No browser is needed, and an agent can run it. It stores made-up data only, in app domains of its own (`hestia.probe` and others that begin with it), and deletes almost all of it at the end.

Most checks speak the protocol directly, so that they can also send what no app should. Those that begin with "client library" use [`hestia-client`](../../packages/client/README.md) as an app does: encrypted, with a vault and several devices.

You need this repository, [Bun and pnpm](../../README.md#development), and `pnpm install`.

## Without a server

```sh
pnpm build                     # once, for the server's pages
pnpm probe all --throwaway     # an empty Hestia of its own, gone afterwards
```

## Against a server

Sign in once. The tool asks for the name and the password, uses them for this and forgets them:

```sh
pnpm probe login --server https://hestia.example.org
```

From then on, without a password:

```sh
pnpm probe check --server https://hestia.example.org
pnpm probe bench --server https://hestia.example.org
pnpm probe logout --server https://hestia.example.org
```

What stays on your computer is the access of an app named "Hestia probe", in `~/.local/state/hestia-probe/`, readable by you alone. It reaches the made-up data of this tool and nothing else, and you can remove it on Hestia's own page.

A **new** server has no account yet. `setup` creates it with the setup token from the log, then does what `login` does:

```sh
export HESTIA_SETUP_TOKEN=$(docker compose logs core | sed -n 's/.*Setup token: //p' | tail -1)
pnpm probe setup               # http://localhost:8080, unless you say otherwise
```

## For agents

```sh
pnpm -s probe all --throwaway --json
```

- `--json` puts the result, and nothing else, on standard output. `-s` keeps pnpm from adding its own lines.
- Exit code 0: all is well. 1: a check failed; `checks` says which, and why. 2: it could not run; `error` says why.
- A run takes about ten seconds, but the server allows ten registrations of apps per minute and address, and one run uses several. Started again right away, it says so on standard error and waits a minute: give it two before calling it stuck.
- It never asks questions unless it runs in a terminal. Everything can come from the environment: `HESTIA_SERVER`, `HESTIA_USERNAME`, `HESTIA_PASSWORD`, `HESTIA_SETUP_TOKEN`, `HESTIA_METRICS`.
- `--only record` runs what has "record" in its name, `--seconds 1` measures for a shorter time.
- One run at a time for each server: a second one refuses to start.

For your own server, run `login` yourself and let the agent use what it leaves behind: then the agent never has your password. The checks that need it (a wrong password, two apps apart, removing an app, signing out, and all of the client library, whose devices have to be let in one by one) are skipped in that case. To include them, set `HESTIA_USERNAME` and `HESTIA_PASSWORD`, best on a test server.

```json
{
  "ok": true,
  "server": { "address": "http://localhost:8080", "version": "0.1.0-source" },
  "startedAt": "2026-12-23T10:00:00.000Z",
  "checks": [{ "name": "access is renewed", "status": "passed", "ms": 4 }],
  "measurements": [
    { "name": "read 1 record of 1 KiB", "parallel": 1, "count": 900, "perSecond": 300, "p50Ms": 3.1, "p95Ms": 4.4, "p99Ms": 6, "maxMs": 9.2 }
  ],
  "serverSide": [
    { "route": "POST /api/v1/records/get 200", "count": 900, "meanMs": 0.4, "p95BelowMs": 1 }
  ]
}
```

## What the numbers mean

- **Measured here, network included.** The first line, the smallest request, shows what the way to the server costs by itself.
- **`serverSide`** is what Hestia measured, without the network. It needs `--metrics http://127.0.0.1:9464/metrics` and [metrics](../../README.md#metrics) switched on; `--throwaway` has them. If others use the server meanwhile, they are in it too. Times there come in steps, hence "95 % below". From another computer, `ssh -L 9464:127.0.0.1:9464 your-server` brings the port to yours.
- **To compare two versions,** measure both on the same computer, one right after the other, with `--seconds 10`. Differences of a few per cent are noise.
- **"client library"** includes encrypting and decrypting on this computer. Unlocking with the passphrase is slow on purpose: it is what makes guessing expensive.
- **The server's disk decides how fast writes are:** Hestia waits until each one is really on it.
- A measurement is a load. On a server that others use, choose a small `--seconds` and `--parallel`.

## What it leaves behind

Hestia keeps a small marker for every deleted record, so that other devices learn of it. The tool uses the same 850 or so names in every run, so they do not pile up.

The client library allows an app one vault per person, for good. So the tool keeps the vault it has made, about 100 small records in it, and its recovery key, which guards nothing but made-up data.
