// SPDX-License-Identifier: Apache-2.0

// What goes to Hestia and what comes back, for the panel "Activity". An app does not need this; it is here so that one
// can see for oneself what the server can read: nothing, but for the calls its own proxy makes. It sits where the SDK
// takes a `fetch` of one's own.

export interface Content {
  readonly bytes: number;
  /** Only for JSON, and only its beginning. */
  readonly text?: string;
}

export interface Entry {
  readonly id: number;
  readonly at: Date;
  readonly method: string;
  readonly path: string;
  readonly status?: number;
  /** Until the answer began. */
  readonly ms?: number;
  /** There was no answer. */
  readonly failed?: true;
  readonly sent?: Content;
  readonly received?: Content;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const mostEntries = 200;
const mostText = 2000;

export class Activity {
  readonly #fetch: Fetch;
  readonly #listeners = new Set<() => void>();
  #entries: readonly Entry[] = [];
  #count = 0;

  constructor(fetchWith: Fetch = (url, init) => fetch(url, init)) {
    this.#fetch = fetchWith;
  }

  readonly entries = () => this.#entries;
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };
  readonly clear = () => this.#set([]);

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const { pathname, search } = new URL(url);
    // Signing in carries codes and tokens, in its address, its bodies and its answers. Of that only the fact is kept.
    const open = pathname.startsWith('/api/');
    const id = ++this.#count;
    const sent = open ? contentOf(init.body) : undefined;
    this.#set([
      {
        id,
        at: new Date(),
        method: init.method ?? 'GET',
        path: open ? pathname + search : pathname,
        ...(sent && { sent }),
      },
      ...this.#entries,
    ]);

    const startedAt = performance.now();
    let answer: Response;
    try {
      answer = await this.#fetch(url, init);
    } catch (error) {
      this.#change(id, { failed: true, ms: performance.now() - startedAt });
      throw error;
    }
    this.#change(id, { status: answer.status, ms: performance.now() - startedAt });
    // Only JSON is read a second time: the live signal never ends, and a file would fill the memory twice.
    if (open && answer.headers.get('Content-Type')?.startsWith('application/json')) {
      answer
        .clone()
        .text()
        .then((text) => this.#change(id, { received: contentOfText(text) }))
        // The SDK reads the same answer and reports what went wrong.
        .catch(() => {});
    }
    return answer;
  };

  #change(id: number, more: Partial<Entry>): void {
    this.#set(this.#entries.map((entry) => (entry.id === id ? { ...entry, ...more } : entry)));
  }

  #set(entries: readonly Entry[]): void {
    this.#entries = entries.slice(0, mostEntries);
    for (const listener of this.#listeners) listener();
  }
}

function contentOf(body: RequestInit['body']): Content | undefined {
  if (typeof body === 'string') return contentOfText(body);
  if (body instanceof Blob) return { bytes: body.size };
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return { bytes: body.byteLength };
  return undefined;
}

function contentOfText(text: string): Content {
  return {
    bytes: new TextEncoder().encode(text).length,
    text: text.length > mostText ? `${text.slice(0, mostText)}…` : text,
  };
}
