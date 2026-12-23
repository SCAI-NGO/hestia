# hestia-protocol

What Hestia and its clients agree on. Apache-2.0, so any app may use it.

It holds the **service classes** (`service-classes.json`). A class names the API a service speaks, not the product: Ollama offers `llm::ollama` and `llm::openai`. Anything not listed is `x::<name>`. New classes are added by pull request.

It also holds the **wire format** (`src/wire.ts`): Valibot schemas and types for the requests and answers, so far those of `/auth`, `/oauth` and `/api/v1`.

## The proxy

`src/proxy.ts`. For an app with the scope `proxy`, if the server names `proxy` among its features.

**1. Ask.** `POST /api/v1/proxy/targets` with `{"origin": "https://api.example.com"}` answers `{"status": "approved"}` or `"waiting"`. The person decides on Hestia's page. 20 can wait, for a week.

**2. Call.** Any method to `/api/v1/proxy`, with the body and headers meant for the target, and two more:

| Header | |
|---|---|
| `X-Hestia-Target` | The full address, with `https://` |
| `X-Hestia-Authorization` | `Bearer` and Hestia's access token. `Authorization` goes to the target as it is |

**3. Read `X-Hestia-Status`** on the answer. If it is there, the answer is the target's and this is its status. If not, Hestia itself is speaking, with its usual error body: `target_not_approved`, `target_blocked`, `target_unreachable`, `bad_target`, `wrong_origin`, `too_large` (over 64 MiB), `too_many_requests` (64 at the same time for one app in one browser).

**A redirect arrives with status 300,** the real one in `X-Hestia-Status`. A browser would follow a 3xx by itself and take Hestia's token along. Whoever follows it must send none of the target's credentials to another origin. Cookies are passed in neither direction.

## The home link

`src/link.ts` and `src/mux.ts`. An app and the program at home (the sidecar) each open a WebSocket to Hestia's relay, which passes on what it cannot read.

**1. To the relay.** The app opens `/api/v1/link/connect` and sends, as text, `{"token": "…", "home": "…"}`: its access token and the home's ID. The sidecar opens `/link/connect` and sends `{"credential": "…"}`. The relay answers `{"ok":true}` or closes with 4401 (refused), 4403 (not yours), 4404 (offline) or 4429 (too many). Before its token ends, the app sends `{"token": "…"}` with a fresh one. Everything binary is passed on. Towards the sidecar, the relay puts five bytes in front: 1 opened, 2 data, 3 closed; and the number of the connection.

**2. The handshake.** `Noise_NNpsk0_25519_ChaChaPoly_SHA256`, the app first. The pre-shared key is the link key, the prologue `hestia-link/1`, the home's ID and the link's ID. The app's first message has the link's ID (16 bytes) in front, so that the sidecar knows which key to take.

**3. Frames.** Each Noise message holds one: length of the content (2 bytes), type (1), stream (4), content, zeros up to 512, 1024, 2048 … or 65,519 bytes. Numbers are big-endian.

| Type | Content | |
|---|---|---|
| 1 `SERVICES` | none, or `Services` | On stream 0: which services may this app use |
| 2 `OPEN` | `Open` | A request. The app counts its streams from 1 and never uses one again |
| 3 `HEAD` | `Head` | Status and headers of the answer |
| 4 `DATA` | bytes | Of the request or the answer |
| 5 `END` | none | That was all of it |
| 6 `ABORT` | none | The app does not want the rest |
| 7 `ERROR` | `Failure` | It failed at home |
| 8 `CREDIT` | 4 bytes | So many bytes more may come: on this stream, or on stream 0 for all of them |
| 9 `WS_OPEN`, 10 `WS_READY` | `SocketOpen`, `SocketReady` | A WebSocket |
| 11 `WS_DATA` | flags, bytes | 1: binary, 2: last piece of this message |
| 12 `WS_CLOSE` | `SocketClose` | |
| 13 `TARGET_OPEN` | `TargetOpen` | As `OPEN`, to an address on the internet. A redirect comes back as it is |
| 14 `TARGET_ASK` | `TargetRequest`, `TargetAnswer` | May this app go there? Asks the person if not |

**Credit.** Each side starts with 256 KiB per stream and 1 MiB for the connection, counted as frames with their zeros. Credit of a stream comes back when the reader takes the data, that of the connection when the data arrives. Whoever sends more is cut off.

Any message that is not what it should be ends the connection.
