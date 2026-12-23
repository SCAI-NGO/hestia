// SPDX-License-Identifier: AGPL-3.0-only
import { requestHeaders, resolveIn, type ServiceEntry } from './services.ts';
import type { Finding, Tested } from './wire.ts';

interface Options {
  inContainer: boolean;
  /** In milliseconds. */
  patience?: number;
}

/** Whether a service is there and speaks what it was entered as. */
export async function probe(service: ServiceEntry, options: Options): Promise<Tested> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), options.patience ?? 10_000);
  const ask: Ask = async (path, init = {}) => {
    const url = resolveIn(service.address, path);
    if (!url) throw new Unlike({ found: 'bad_address' });
    const response = await fetch(url, {
      ...init,
      headers: requestHeaders(service, Object.entries(init.headers ?? {})),
      redirect: 'manual',
      signal: stop.signal,
      decompress: true,
    });
    if (response.status === 401 || response.status === 403) {
      throw new Unlike({ found: service.header ? 'key_refused' : 'key_missing' });
    }
    const place = response.headers.get('Location');
    if (response.status >= 300 && response.status < 400 && place) {
      throw new Unlike({ found: 'elsewhere', address: new URL(place, url).href });
    }
    return response;
  };
  try {
    const known = service.classes.map((id) => speaks[id]).filter((test) => test !== undefined);
    const findings: Finding[] = [];
    for (const test of known) findings.push(await test(ask));
    if (findings.length > 0) return { works: true, findings };
    await ask('/');
    return { works: true, findings: [{ found: 'answers' }] };
  } catch (error) {
    const finding =
      error instanceof Unlike
        ? error.finding
        : stop.signal.aborted
          ? ({ found: 'no_answer' } as const)
          : unreachable(service, options);
    return { works: false, findings: [finding] };
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

function unreachable({ address }: ServiceEntry, { inContainer }: Options): Finding {
  const { hostname, host } = new URL(address);
  const isHere = /^(localhost|127\..*|\[::1\])$/.test(hostname);
  // The address would be right outside: in a container it is the container's own.
  const found = isHere ? (inContainer ? 'nothing_container' : 'nothing') : 'nothing_far';
  return { found, host };
}

/** It answers, but not as it should. */
class Unlike extends Error {
  readonly finding: Finding;

  constructor(finding: Finding) {
    super(finding.found);
    this.finding = finding;
  }
}

type Ask = (
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>;

/** By class: says what it found, or throws. */
const speaks: Record<string, ((ask: Ask) => Promise<Finding>) | undefined> = {
  async 'llm::ollama'(ask) {
    const answer = await jsonOf(await ask('/api/version'));
    if (typeof answer?.version !== 'string') {
      throw new Unlike({ found: 'not_ollama' });
    }
    return { found: 'ollama', version: answer.version.slice(0, 40) };
  },
  async 'llm::openai'(ask) {
    for (const path of ['/v1/models', '/models']) {
      const answer = await jsonOf(await ask(path));
      if (!Array.isArray(answer?.data)) continue;
      return { found: 'openai', count: answer.data.length };
    }
    throw new Unlike({ found: 'not_openai' });
  },
  async 'mcp::http'(ask) {
    const response = await ask('/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'hestia-sidecar', version: '1' },
        },
      }),
    });
    const isStream = response.headers.get('Content-Type')?.startsWith('text/event-stream');
    const answer = isStream ? await firstEvent(response) : await jsonOf(response);
    const name = (answer?.result as { serverInfo?: { name?: unknown } } | undefined)?.serverInfo
      ?.name;
    if (typeof name !== 'string') throw new Unlike({ found: 'not_mcp' });
    return { found: 'mcp', name: name.slice(0, 60) };
  },
};

type Answer = Record<string, unknown> | null;
const largest = 4 * 1024 * 1024;

/** Reads until `enough` says so. What is longer than any sensible answer ends there. */
async function read(response: Response, enough: (text: string) => boolean): Promise<string> {
  let text = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body ?? []) {
    text += decoder.decode(chunk, { stream: true });
    if (enough(text) || text.length > largest) break;
  }
  return text;
}

async function jsonOf(response: Response): Promise<Answer> {
  const text = await read(response, () => false);
  return response.ok ? parse(text) : null;
}

async function firstEvent(response: Response): Promise<Answer> {
  const events = /^data: ?(.*)\r?\n\r?\n/m;
  return parse(events.exec(await read(response, (text) => events.test(text)))?.[1] ?? '');
}

function parse(text: string): Answer {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' ? (value as Answer) : null;
  } catch {
    return null;
  }
}
