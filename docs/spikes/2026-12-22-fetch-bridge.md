# Spike: can a custom fetch carry the official client libraries?

**Yes.** The official OpenAI, Ollama and MCP clients work unchanged over a replacement `fetch` that sends everything through one WebSocket, streaming and cancellation included. All 19 checks pass in Bun, Chromium, Firefox and WebKit. Code: [`spikes/fetch-bridge`](../../spikes/fetch-bridge/) (throwaway).

## What was tried

A `fetch` in the app turns each request into frames with a stream number. A small sidecar on the other end calls the local service and sends the answer back as it arrives.

| Client | Against | Works |
|---|---|---|
| `openai` 7.80.0 | Real Ollama 0.40.25 with `smollm2:135m`, and a synthetic server | Lists, whole and streamed answers, leaving the loop, `AbortSignal`, its own timeout, typed errors, file upload |
| `ollama` 0.6.4 (`ollama/browser`) | Real Ollama | Lists, whole and streamed answers, `abort()` |
| `@modelcontextprotocol/client` 2.6.0 | Official MCP server library 2.6.0 | Tools, progress, cancellation; protocol 2025-11-25 with sessions, and 2026-07-28 without |
| `@modelcontextprotocol/sdk` 1.32.3 (older line) | The same server | Session, and a message the server sends by itself |

- **Cancelling reaches the service.** Real Ollama ended a request for up to 4,000 tokens after about 0.07 to 0.15 s; the synthetic server saw the connection close, also when the app gave up before any answer.
- **A slow answer blocks nobody.** 30 requests finished in 4 to 28 ms while a stream was open.
- **A reader that stops holds the service back.** Of 100 MB, 6 to 9 MB had left the service when nothing more was read: 256 KiB allowed by us, the rest in buffers of Bun and the system.

## What the replacement must do itself

- Answers without a body (204, 304) need `null` as their body. Without this, the run hung.
- Turn every form of a call into one: `new Request(...)` does it, `FormData` included.
- Give credit per stream. A WebSocket alone has no brake.

## What did not work, and limits

- **The first run failed two streaming checks.** The cause was the tiny model, which stopped after 7 chunks, not the bridge; a longer question fixed the test.
- **Request bodies are read whole before sending.** Large uploads therefore sit in memory. Chosen for simplicity, because support for streamed request bodies differs between browsers; not measured.

## Not tested

- Encryption. The Noise spike is separate, and the two were not combined.
- Hestia in the middle, a real network with delay, and reconnecting.
- vLLM, a third-party MCP server, MCP sign-in with OAuth, and a replacement for `WebSocket`.
- Phones, and the Safari app itself: WebKit here is Playwright's build on Linux.

## Run it again

```sh
cd spikes/fetch-bridge && pnpm install --ignore-workspace
ollama pull smollm2:135m
bun run.ts bun
bun run.ts browsers chromium firefox webkit   # needs Playwright's browsers
```
