# Home link and CORS proxy: specification

**Date:** 23 December 2026
**Status:** Approved by Chris on 23 December 2026, who decided the points marked **(Chris)**. Everything else is Claude's call and may be overruled.
**Builds on:** [the design](../../hestia-v1-design.md), sections 6, 8, 9 and 9.1; ADRs 0008, 0012, 0013, 0025; the spikes on [fetch](../../spikes/2026-12-22-fetch-bridge.md) and [Noise](../../spikes/2026-12-22-noise-psk.md).

## 1. What it is for

A person runs a small program, the sidecar, at home. Their apps then reach Ollama, an MCP server or any other HTTP API there from anywhere, and Hestia cannot read any of it. The same program can also stand in for Hestia's CORS proxy, so that Hestia does not see that traffic either.

**Success:** Chatsuki on a phone streams an answer from Ollama at home, over a Hestia on a rented server, after one scan of a QR code.

**Failure, even if it works:** a user believes they are safe when they are not. The interface therefore says what is open, why, and how to close it.

| In | Out |
|---|---|
| HTTP with every method, SSE, NDJSON, WebSocket, MCP over streamable HTTP | gRPC, web interfaces, VPN **(Chris)** |
| CORS proxy in Hestia, and at home as the safe option **(Chris)** | Sharing a home link with other people |
| Docker, rootless Podman and Linux, amd64 and arm64 **(Chris: Linux and Docker first)** | Windows and macOS programs, for now |

Shipped as the pre-release after 0.1.0-pre.1, with an audit of its own **(Chris)**.

## 2. Approaches considered

| Question | Taken | Not taken |
|---|---|---|
| Encryption | `snow` as WebAssembly, `Noise_NNpsk0_25519_ChaChaPoly_SHA256` **(Chris)** | JavaScript libraries: none is reviewed. TLS inside the tunnel: browsers cannot open one |
| Where the relay runs | A process of its own, `hestia-link`, without the data folder (design, section 3) | Inside core: one flaw in parsing foreign traffic would lie next to the databases |
| How the relay checks access | It passes the caller's own token on to core and asks | A shared secret (ADR 0025 left this open): one more secret to create and protect, and it could ask about anybody |
| The sidecar's interface | In the home network over HTTPS **(Chris)** | This computer only: too cumbersome for machines without a screen |

## 3. Parts

```
packages/noise      hestia-noise    Apache-2.0   snow as WebAssembly, nothing else
packages/protocol   link.ts         Apache-2.0   frames, codes, limits
packages/client     link/, proxy/   Apache-2.0   what apps use
apps/link           hestia-link     AGPL         the relay, in Hestia's Compose file
apps/proxy          hestia-proxy    AGPL         the CORS proxy, likewise
apps/net            hestia-net      AGPL         address checks, for proxy and sidecar
apps/sidecar        hestia-sidecar  AGPL         the program at home, with its interface
```

`packages/noise` holds the Rust source **and** the built module. CI builds it again and compares the bytes, then runs the published test vectors. Nobody else needs Rust.

## 4. Setting up

**Adding a home link.** In Hestia's account the person chooses "Add a home link" and names it. Hestia shows a one-time code, valid for ten minutes, that holds the server's address. The sidecar exchanges it for its credential: 256 random bits, of which Hestia keeps a hash.

**First start of the sidecar.** The log shows a setup code, the addresses of the interface and the certificate's fingerprint. Without the code nobody can set the password, so nobody else in the network can be first. Then: password, code from Hestia, first service.

**Linking an app.** The person chooses the services this app may use and whether it may use the proxy. The sidecar shows a QR code, also as text and, with `hestia-sidecar link`, in the terminal. It holds a version, the sidecar's ID, a random link ID and the random 256-bit link key. The interface says that the app can do everything the chosen services offer.

**In the app.** `hestia.link.add(code)` keeps the key as an encrypted record under the app's vault key, so all of the person's devices with this app have it. An app never handles the key itself. While the vault is locked there is no link, and locking it ends the connections.

**Removing.** Deleting the app in the sidecar ends its connections at once. Removing the home link in Hestia, or the app, ends them within 30 seconds.

**A lost device** loses its access to Hestia, and with it the way to the sidecar. Its link key would still serve somebody who controls the Hestia server. The SDK's documentation therefore tells apps to suggest linking anew.

## 5. The connection

1. The sidecar keeps one outgoing WebSocket to `hestia-link` and sends its credential as the first message.
2. An app opens a WebSocket when it first needs one, and sends its access token and the sidecar's ID as the first message: browsers cannot set headers here, and tokens do not belong in addresses.
3. The relay asks core with that token. Core answers only for the caller: which sidecars, and which origin the app has. The relay compares the `Origin` header.
4. It repeats the question every 30 seconds. The app sends a fresh token before the old one ends.
5. App and sidecar carry out the Noise handshake. The prologue binds protocol version, sidecar ID and link ID. The sidecar does nothing for an app before the first message after the handshake has been verified.

**Inside,** each Noise message carries one frame: type, stream number, payload.

| Frame | Purpose |
|---|---|
| `SERVICES` | Ask for and give the list: ID, name, classes. Never an address |
| `OPEN`, `HEAD`, `DATA`, `END` | Request and answer, both streamed |
| `WS_OPEN`, `WS_READY`, `WS_DATA`, `WS_CLOSE` | WebSocket, with text or binary, message boundaries, close code and reason |
| `ABORT`, `ERROR` | Cancelled by the app; failed at home |
| `CREDIT` | How much more the reader takes, per stream and per connection |

- **Sizes are hidden, times are not.** Every message is padded to 512 bytes or the next power of two, up to the 65,535 bytes Noise allows. Without this, the lengths of streamed tokens would say much about the text. When something is sent, and roughly how much, stays visible to Hestia.
- **The relay cannot be filled.** Credit allows 256 KiB per stream and 1 MiB per connection. Whoever sends more is disconnected.
- **Altered, repeated or reordered messages** end the connection, since Noise counts them.
- A connection ends after two idle minutes and is replaced after an hour, once nothing is running.
- A broken connection fails the running requests. They are not resumed, because repeating a request is the app's decision.

**Limits:** 5 sidecars per person, 64 app connections per sidecar, 128 streams per connection, 64 KiB of headers, 64 MiB per request body, 16 MiB per WebSocket message. Answers have no limit.

## 6. The sidecar

**Services.** Name, address, class, and optionally a header with the service's own key. The sidecar tests whether the service answers as its class.

- The path must stay below the address entered. Redirects are given back, not followed.
- `Host` is the service's own. `Origin`, `Referer`, `Cookie`, `Set-Cookie` and hop-by-hop headers are dropped. Ollama, for one, refuses unknown origins.
- Addresses in the home network are allowed here, since the owner entered them. Only the addresses where clouds keep their credentials are refused, such as `169.254.169.254`. Not all link-local ones: under rootless Podman the computer itself is `169.254.1.2`.

**Interface.** One password, at least 12 characters, with a limit on attempts.

| Port | For | |
|---|---|---|
| 7443, HTTPS | The home network | The certificate is made at the first start; the browser warns the first time. It can carry further names and addresses, such as those of a tailnet. A certificate of one's own can be given |
| 7480, HTTP | This computer | Answers only to the name `localhost` or `127.0.0.1`, whatever the port, so that an SSH tunnel works too. Compose publishes it only there. No warning |

Which network the interface appears in is decided by the published port, as usual with Docker; the README shows "this computer only", "one address" and "everywhere".

A container cannot reach a service that listens on the host's `127.0.0.1`, as Ollama does by default. The README shows both ways out: letting the service listen on Docker's network, or running the sidecar in the host's network, where it takes its listening address from a variable.

**After a restart** the sidecar runs again by itself **(Chris)**. Its keys then lie readable in its folder, for its own user only. With "Ask for the password after a restart" they are encrypted with a key derived from the interface's password (scrypt, AES-256-GCM), and the sidecar stays offline until somebody signs in. There is one password for both, not two.

**Headless.** A configuration file replaces the interface's settings; the interface then only shows them. Secrets can be given as files. `hestia-sidecar link` makes a link in the terminal.

**What it notes:** per app, the last connection and the amount of traffic, in memory only. Nothing about paths, targets or content, neither there nor in the log.

## 7. Security notes (Chris)

The interface says what in this setup is not fully safe, in two degrees, so that red keeps its meaning.

| Degree | When | Where |
|---|---|---|
| **Red** | A protection was switched off | A symbol on every page, leading to the security page |
| **Amber** | A default that could be stricter | The security page only |

Every note says **what** is open, **why** it matters, and **how to close it**, step by step for this setup. It goes away by itself once fixed. With none left the page says "No open notes", never "100 % secure".

| Note | Degree |
|---|---|
| The interface is reachable in the network without HTTPS | Red |
| The proxy may reach any public address | Red |
| Keys are readable on this computer's disk | Amber |
| A service in the network is reached without HTTPS | Amber |

Hestia's own proxy page uses the same notes: any public address (red), and that Hestia sees proxied traffic while a home link could carry it (amber).

## 8. CORS proxy

> Changed by [ADR 0055](../../adr/0055-the-app-names-the-route-for-each-call.md): the app names the route for each call, and the SDK stores no choice.

Two routes, one set of rules (`apps/net`):

| | In Hestia | At home |
|---|---|---|
| Who sees keys and content in passing | The Hestia server | Only the person's own computer |
| Address the provider sees | The server's | The home's |
| Targets are approved | On Hestia's page | In the sidecar's interface |
| Works away from home | Always | While the sidecar runs; new targets only from home |

- Approval is per app and exact origin. An app can ask for a target; the request waits in the interface concerned, at most 20 of them.
- "Any public address" is off by default and shows a red note.
- Only HTTPS. Private, loopback, link-local, metadata and other special addresses are refused, for IPv4 and IPv6, at the address actually connected to. So the proxy at home is no way into the home network; only listed services are.
- The way at home is chosen by itself once an app is linked with it. **If the sidecar is offline, the SDK never falls back to Hestia's proxy.** It says so, and the person decides.
- `hestia-proxy` can be switched off for a whole server. The discovery document says what is on.

Chatsundere's proxy and its 56 tests are ported to `apps/net` and `apps/proxy`, tests first.

## 9. For apps

```ts
hestia.link.add(code: string): Promise<Home>;
hestia.link.homes(): Promise<Home[]>;                  // { id, name, online, linked }
hestia.link.remove(id: string): Promise<void>;
hestia.services(classes: string[]): Promise<Service[]>;

interface Service {
  id: string; name: string; classes: string[]; home: Home;
  url: string;                                         // a base address for libraries, never a real one
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
}

hestia.proxy.routes(): Promise<{ id: string; name: string; readsTraffic: boolean; online: boolean }[]>;
hestia.proxy.use(id: string): Promise<void>;           // remembered, encrypted, for all devices
hestia.proxy.ask(origin: string): Promise<'approved' | 'waiting'>;
hestia.proxy.fetch: typeof fetch;
```

- Failures of `fetch` are a `TypeError`, as libraries expect, with a `HestiaError` as `cause`. New codes: `home_offline`, `not_linked`, `target_not_approved`.
- The encryption is loaded only when a link is used. **An app with a strict Content Security Policy needs `'wasm-unsafe-eval'` in `script-src`.** This allows WebAssembly, not `eval`.

## 10. Who sees what

| | Content, keys, paths | Services, targets | Who, when, how much |
|---|---|---|---|
| App, sidecar | Yes | Yes | Yes |
| Local service | Its own | – | Its own |
| Hestia, home link | **Never** | **Never** | Yes, amounts rounded |
| Hestia, own proxy | In passing, never kept | Approved targets | Yes |
| AI provider | What is sent to it | – | Yes, with the address of server or home |

This meets the confidentiality part of C2Zero. It leaves C2Duress open to apps: no keys readable at home if so chosen, no link while the vault is locked. C3 is not within reach, because the relay sees who connects and when.

## 11. Tests

Beyond section 13 of the design:

- Vectors for `hestia-noise`; the same suite in Bun, Chromium, Firefox and WebKit.
- A relay under our control that alters, drops, repeats, reorders and swaps, and searches everything it passes on for planted markers.
- The official OpenAI, Ollama and MCP clients unchanged, end to end over real Hestia, for the first time with encryption and relay. WebSocket with text, binary, large messages, close codes and backpressure.
- Real Ollama. vLLM only if one can be had; otherwise the README says it was not tried.
- Removal of app, link and home link while a stream runs.
- Every special address range, rebinding and redirects, against both proxies.
- Every security note appears, and disappears once fixed.

**Will stay untested here:** real phones and Safari itself, a real home network, Docker on a Raspberry Pi.

## 12. Changes to the design

1. Section 9.1, interface: reached from the network over HTTPS, not plain HTTP. Until now the design did not say.
2. Section 9.1, storing the link key: the SDK does it, since it keeps the vault now.
3. Section 9, proxy: also available at home.

Each becomes a decision record in the pull request that builds it.
