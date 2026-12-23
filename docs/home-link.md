# The program at home

Your apps can use services on your own computer from anywhere: Ollama, an MCP server, any HTTP API. A small program there, `hestia-sidecar`, opens a line to your Hestia. No port has to be opened in your router, and Hestia cannot read what passes through it.

> **For made-up data only,** as all of Hestia. The home link has had [an audit of our own](audits/2026-12-23-home-link.md), but none by people from outside. There are no published images yet either; until then, [build it yourself](#from-source).

You need a Hestia with home links (any that was not started with `HESTIA_HOME_LINK=off`), and at home Linux with Docker or Podman, or Linux alone.

## Set it up

1. **Start it.** Put [`compose.yaml`](../apps/sidecar/compose.yaml) into a folder of its own and run there:

   ```sh
   docker compose up -d
   docker compose logs sidecar
   ```

   The log shows the addresses of its pages, the fingerprint of its certificate, and a setup code.

2. **Open its pages:** on the same computer <http://localhost:7480>, from another one `https://<name or address of the computer>:7443`. There the browser warns, because nobody vouches for a certificate made at home. Let it show you the certificate and compare the SHA-256 fingerprint with the one in the log. If they are the same, go on; nobody is in between.

3. **Enter the setup code and choose a password.** There is no way to reset it. If you forget it, delete the data (`docker compose down --volumes`) and set everything up again.

4. **Connect it with Hestia.** Open your account there, choose "Add a home link", and paste the code into the page at home. It is good for ten minutes, once.

5. **Add a service,** and let the page test it. If nothing answers, see [below](#a-service-that-listens-on-127001-only).

6. **Link an app.** Choose what it may use, and scan the QR code with the app or paste the text there. One scan is enough for all your devices with this app. The app can do everything the services offer, also change and delete.

## Calls to the internet

Some APIs do not answer a web page, so somebody has to call them for the app. An app you have linked here lets this computer do it: Hestia cannot read these calls, and the provider sees your home's address.

The app asks for each address. It waits on the page "Apps", under "Calls to the internet", until you allow it. An app that only needs this can be linked without any service, in the pages (the command `link` wants one).

- **Your home stays closed:** addresses in your network and on this computer are refused, whatever a name points to. For those, enter a service. In a container the program cannot tell which IPv6 addresses belong to your home, so it calls none; an address that exists on IPv6 only then needs [the computer's network](#a-service-that-listens-on-127001-only).
- **"Any public address"** saves the asking, and lets the app send anything anywhere under your address. A red sign reminds you.
- **While this computer is away, the calls fail.** Hestia does not take them over. An app can make a call through Hestia only by saying so, and only to addresses you have allowed there too.

## A computer without a screen

Its pages are there for your whole network, so any browser will do. In the terminal it works, too:

```sh
docker compose exec sidecar hestia-sidecar status
docker compose exec sidecar hestia-sidecar connect 'hestia-home:1.…'
docker compose exec sidecar hestia-sidecar link Notes --service Ollama   # shows the QR code
```

Services can come from a file instead of the pages, which then only show them:

```yaml
services:
  - name: Ollama
    address: http://host.docker.internal:11434
    class: llm::ollama
  - name: Tools
    address: https://nas.example:3000/mcp
    class: mcp::http
    header:
      name: Authorization
      value_file: /run/secrets/tools   # its content is sent as it stands, such as "Bearer …"
```

Give its place in the container with `HESTIA_SIDECAR_CONFIG`, and mount it there. A link remembers a service by its name.

To keep the pages out of your network altogether, publish them for this computer only (next section) and open a tunnel when you need them: `ssh -L 7480:localhost:7480 <computer>`, then <http://localhost:7480> on yours.

## Who can open the pages

`HESTIA_SIDECAR_ADDRESS` in a file `.env` beside `compose.yaml` decides where port 7443 is open:

| Value | The pages are open to |
|---|---|
| nothing | every network this computer is in |
| `192.168.1.5`, one of its addresses | that network only, for example your home or your VPN |
| `127.0.0.1` | this computer only |

Docker goes past firewalls such as `ufw` and `firewalld`, so rely on this setting and not on them. Rootless Podman does not: open port 7443 in your firewall there.

Port 7480 has no HTTPS. It answers only to the names `localhost` and `127.0.0.1`, so leave its `127.0.0.1` in the file as it is.

**A certificate without a warning.** If you have one, for example from Tailscale or your own authority, mount both files and name them in `HESTIA_SIDECAR_CERT_FILE` and `HESTIA_SIDECAR_KEY_FILE`. They must be readable for user 1000. A renewed one is taken within a day. Without one of your own, `HESTIA_SIDECAR_NAMES` adds names and addresses to the one made here, so that at least the name fits once you have made your browser trust it.

## A service that listens on 127.0.0.1 only

Ollama does so by default, and a container cannot reach it: in there, `127.0.0.1` is the container itself. There are two ways out.

**Let the service listen on Docker's network, too.** For Ollama as a system service: `sudo systemctl edit ollama`, enter the following, then `sudo systemctl restart ollama`. The service's address in the pages is `http://host.docker.internal:11434`.

```ini
[Service]
Environment=OLLAMA_HOST=0.0.0.0
```

With `0.0.0.0` your whole network can use Ollama, without a password. If your firewall does not close port 11434, take the address Docker gives this computer instead, usually `172.17.0.1`; the command `ollama` then needs the same `OLLAMA_HOST`. A firewall must let the containers through to this port.

**Or let the program share the computer's network.** Then `http://localhost:11434` works as it is. Put this beside `compose.yaml`, as `compose.override.yaml`:

```yaml
services:
  sidecar:
    network_mode: host
    hostname: !reset null
    ports: !reset null
    extra_hosts: !reset null
    environment:
      HESTIA_SIDECAR_HTTP: 127.0.0.1:7480
      HESTIA_SIDECAR_HTTPS: 0.0.0.0:7443   # here instead of HESTIA_SIDECAR_ADDRESS
```

The program is then less closed off: it can reach whatever listens on this computer. It still offers apps only what you have entered.

A service in another Compose project is reached by its name, once both are in one network.

## What is not fully safe

The page "Security" says what in your setup is open, why it matters and how to close it. If you have switched a protection off, a red sign on every page leads there. Two things worth knowing:

- **After a restart** the program starts again by itself. Its keys lie readable in its folder for that. "Ask for the password after a restart" encrypts them with your password; your apps then have to wait after each restart until you have signed in.
- **`HESTIA_SIDECAR_PLAIN_HTTP=true`** opens port 7480 to other names and addresses. Everybody in the network can then read your password. There is hardly a reason for it.

If you lose a device, sign it out in the app and link the app anew.

## Update, stop, remove

```sh
docker compose pull && docker compose up -d   # update; links and certificate stay
docker compose down                           # stop
docker compose down --volumes                 # remove, with all keys
```

Remove the home link in your Hestia account as well.

**A backup** of the volume holds the keys. Two programs with the same data push each other out, so never start a copy beside the original.

## Without Docker

`pnpm --filter hestia-sidecar compile` makes one file for each processor, x86-64 and ARM, with everything inside (about 110 MB). [`hestia-sidecar.service`](../apps/sidecar/hestia-sidecar.service) runs it with systemd as a user of its own that may write to its own folder only:

```sh
sudo install apps/sidecar/dist/hestia-sidecar-linux-x64 /usr/local/bin/hestia-sidecar
sudo cp apps/sidecar/hestia-sidecar.service /etc/systemd/system/
sudo systemctl enable --now hestia-sidecar
journalctl -u hestia-sidecar
sudo HESTIA_SIDECAR_DATA=/var/lib/hestia-sidecar hestia-sidecar link Notes --all
```

Settings go into `/etc/hestia-sidecar.env`.

## From source

In a clone of this repository:

```sh
docker build -t hestia-sidecar -f apps/sidecar/Dockerfile .
cd apps/sidecar && HESTIA_SIDECAR_IMAGE=hestia-sidecar docker compose up -d --pull never
```

## Settings

| Variable | What it does | Without it |
|---|---|---|
| `HESTIA_SIDECAR_NAMES` | Further names and addresses for the certificate, separated by commas | none |
| `HESTIA_SIDECAR_CERT_FILE`, `HESTIA_SIDECAR_KEY_FILE` | A certificate of your own, as PEM files | one is made here |
| `HESTIA_SIDECAR_CONFIG` | A file with the services | they are entered in the pages |
| `HESTIA_SIDECAR_PLAIN_HTTP` | `true` lets other computers in without HTTPS | `false` |
| `HESTIA_SIDECAR_HTTPS`, `HESTIA_SIDECAR_HTTP` | Address and port on which the program itself listens | `0.0.0.0:7443`, `127.0.0.1:7480` (image: `0.0.0.0:7480`) |
| `HESTIA_SIDECAR_DATA` | Its folder | `~/.local/share/hestia-sidecar` (image: `/data`) |
| `HESTIA_SIDECAR_ADDRESS`, `HESTIA_SIDECAR_IMAGE` | For `compose.yaml` only: where port 7443 is open, and which image runs | `0.0.0.0`, `ghcr.io/scai-ngo/hestia-sidecar:prerelease` |

## What was tried, and what was not

Tried automatically: Docker on x86-64, both ways of reaching the computer, restarts of either side, and that no log holds what was said. Tried once by hand: rootless Podman 4.9 with this `compose.yaml`, up to its pages and a service on the computer; the single file without Docker, started on x86-64.

**How fast it is,** measured once on one machine that ran everything, with real Ollama 0.40 and `smollm2:135m`, in Chromium: the first word came after 29 ms instead of 23, then 60 tokens a second instead of 69 while model, browser and Hestia shared four processors. A small request took 2.5 ms instead of 0.6, and a large answer came with 45 MB a second. Over the internet your line at home sets the pace.

Not tried: a call to a real address on the internet (the tests have made-up ones), ARM (the image and the file are built, never started), Podman 5 and its other network, the systemd unit beyond a check of its syntax, certificates from Tailscale, real phones and Safari.
