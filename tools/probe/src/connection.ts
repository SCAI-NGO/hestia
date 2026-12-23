// SPDX-License-Identifier: AGPL-3.0-only
import { ErrorBody, OAuthErrorBody } from 'hestia-protocol';
import * as v from 'valibot';

/** Something the person can act on: shown as it is, without a stack. */
export class Problem extends Error {}

/** The server said no. */
export class Refused extends Error {
  readonly status: number;
  readonly code: string;

  constructor(what: string, status: number, code: string, message: string) {
    super(`${what} answered ${status} ${code}: ${message}`);
    this.status = status;
    this.code = code;
  }
}

export interface Call {
  readonly method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  readonly headers?: Record<string, string>;
  /** Sent as JSON, unless it is text or bytes already. */
  readonly body?: unknown;
}

const timeoutMs = 120_000;

/** One Hestia server, by its public address. */
export class Connection {
  readonly origin: string;
  /** Told when the server wants us to wait. */
  readonly #say: (text: string) => void;

  constructor(address: string, say: (text: string) => void = () => {}) {
    const url = URL.parse(address);
    const local = url?.hostname === 'localhost' || url?.hostname === '127.0.0.1';
    const secure = url?.protocol === 'https:' || (url?.protocol === 'http:' && local);
    if (!url || !secure || url.href !== `${url.origin}/`) {
      throw new Problem(
        `Not an address of a server: write it like https://hestia.example (http:// only for localhost).`,
      );
    }
    this.origin = url.origin;
    this.#say = say;
  }

  /** The bare answer, whatever its status. */
  async fetch(path: string, { method = 'GET', headers = {}, body }: Call = {}): Promise<Response> {
    const json = body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array);
    try {
      return await fetch(this.origin + path, {
        method,
        headers: { ...(json && { 'Content-Type': 'application/json' }), ...headers },
        body: json
          ? JSON.stringify(body)
          : ((body as string | Uint8Array<ArrayBuffer> | undefined) ?? null),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Problem(`${this.origin} cannot be reached: ${reason}`);
    }
  }

  /** An answer with one of the statuses in `expected`; anything else throws `Refused`. */
  async ask(path: string, call: Call = {}, expected: readonly number[] = [200, 201, 204]) {
    let answer = await this.fetch(path, call);
    // Signing in and registering are limited per minute, and an agent that tests in a loop gets there.
    if (answer.status === 429 && !expected.includes(429)) {
      const seconds = Math.min(Number(answer.headers.get('Retry-After')) || 60, 60);
      this.#say(`The server limits attempts: waiting ${seconds} seconds.`);
      await Bun.sleep(seconds * 1000);
      answer = await this.fetch(path, call);
    }
    if (expected.includes(answer.status)) return answer;
    const body: unknown = await answer.json().catch(() => undefined);
    const own = v.safeParse(ErrorBody, body);
    const oauth = v.safeParse(OAuthErrorBody, body);
    const { code, message } = own.success
      ? own.output.error
      : oauth.success
        ? { code: oauth.output.error, message: oauth.output.error_description }
        : { code: '', message: 'without a reason in the form Hestia gives one' };
    // Without the query, which may hold a code.
    throw new Refused(path.split('?', 1)[0] ?? path, answer.status, code, message);
  }

  async read<const S extends v.GenericSchema>(
    schema: S,
    path: string,
    call?: Call,
    expected?: readonly number[],
  ): Promise<v.InferOutput<S>> {
    return parse(schema, await this.ask(path, call, expected), path);
  }
}

/** The JSON of an answer, which must have the form the protocol gives it. */
export async function parse<const S extends v.GenericSchema>(
  schema: S,
  answer: Response,
  what: string,
): Promise<v.InferOutput<S>> {
  const parsed = v.safeParse(schema, await answer.json().catch(() => undefined));
  if (parsed.success) return parsed.output;
  const [issue] = parsed.issues;
  const where = v.getDotPath(issue) ?? 'the answer';
  throw new Error(`${what.split('?', 1)[0]}: ${where} is not in the form of the protocol`);
}
