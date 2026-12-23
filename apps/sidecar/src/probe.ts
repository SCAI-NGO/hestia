// SPDX-License-Identifier: AGPL-3.0-only
import { requestHeaders, resolveIn, type ServiceEntry } from './services.ts';
import type { Tested } from './wire.ts';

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
    if (!url) throw new Unlike('The address cannot be used.');
    const response = await fetch(url, {
      ...init,
      headers: requestHeaders(service, Object.entries(init.headers ?? {})),
      redirect: 'manual',
      signal: stop.signal,
      decompress: true,
    });
    if (response.status === 401 || response.status === 403) {
      throw new Unlike(
        service.header
          ? 'It answers, but refuses the key you entered.'
          : 'It answers, but asks for a key. Enter it with the service.',
      );
    }
    const place = response.headers.get('Location');
    if (response.status >= 300 && response.status < 400 && place) {
      throw new Unlike(
        `It sends its visitors on to ${new URL(place, url).href}. Enter that address instead.`,
      );
    }
    return response;
  };
  try {
    const known = service.classes.map((id) => speaks[id]).filter((test) => test !== undefined);
    const says: string[] = [];
    for (const test of known) says.push(await test(ask));
    if (says.length > 0) return { works: true, says: says.join(' ') };
    await ask('/');
    return { works: true, says: 'It answers. Only an app can tell if it is the right service.' };
  } catch (error) {
    if (error instanceof Unlike) return { works: false, says: error.message };
    return { works: false, says: stop.signal.aborted ? silent : unreachable(service, options) };
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

const silent = 'There was no answer in time.';

function unreachable({ address }: ServiceEntry, { inContainer }: Options): string {
  const { hostname, host } = new URL(address);
  const isHere = /^(localhost|127\..*|\[::1\])$/.test(hostname);
  if (isHere && !inContainer) return `Nothing answers at ${host}. Is the service running?`;
  if (isHere) {
    return `Nothing answers at ${host}. This program runs in a container, where ${hostname} is the container itself. For a service on the same computer enter host.docker.internal instead, and let the service listen there too, not only on 127.0.0.1.`;
  }
  return `Nothing answers at ${host}. Is the service running, and does it listen for other computers?`;
}

/** It answers, but not as it should. The message is for the person. */
class Unlike extends Error {}

type Ask = (
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<Response>;

/** By class: says what it found, or throws. */
const speaks: Record<string, ((ask: Ask) => Promise<string>) | undefined> = {
  async 'llm::ollama'(ask) {
    const answer = await jsonOf(await ask('/api/version'));
    if (typeof answer?.version !== 'string') {
      throw new Unlike('It answers, but not as Ollama does.');
    }
    return `Ollama ${answer.version.slice(0, 40)} answers.`;
  },
  async 'llm::openai'(ask) {
    for (const path of ['/v1/models', '/models']) {
      const answer = await jsonOf(await ask(path));
      if (!Array.isArray(answer?.data)) continue;
      const { length } = answer.data;
      return `It answers and offers ${length} ${length === 1 ? 'model' : 'models'}.`;
    }
    throw new Unlike('It answers, but not as an OpenAI-compatible service does.');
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
    if (typeof name !== 'string') throw new Unlike('It answers, but not as an MCP server does.');
    return `The MCP server "${name.slice(0, 60)}" answers.`;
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
