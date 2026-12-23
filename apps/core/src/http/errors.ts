// SPDX-License-Identifier: AGPL-3.0-only
import type { ErrorBody, OAuthErrorBody } from 'hestia-protocol';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import * as v from 'valibot';

/** An error the client is told about: `code` for programs, `message` for people. */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly headers: Record<string, string>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    headers: Record<string, string> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.headers = headers;
  }
}

export const diskFull = () =>
  new ApiError(
    507,
    'disk_full',
    'The disk of this server is full. Whoever runs it has to make room.',
  );

/** An error in the form OAuth clients expect; `code` is one of the OAuth standards' own. */
export class OAuthError extends ApiError {}

/** Turns whatever was thrown into an answer; what nobody expected goes to the log, without the request. */
export function onError(error: Error, c: Context): Response {
  if (error instanceof OAuthError) {
    const body: OAuthErrorBody = { error: error.code, error_description: error.message };
    return c.json(body, error.status, error.headers);
  }
  if (error instanceof ApiError) {
    const body: ErrorBody = { error: { code: error.code, message: error.message } };
    return c.json(body, error.status, error.headers);
  }
  // The last bytes went in spite of the reserve, to whatever else lives on this disk.
  if (/^(SQLITE_FULL|ENOSPC|EDQUOT)/.test((error as NodeJS.ErrnoException).code ?? '')) {
    console.error('The disk is full.');
    const { status, code, message } = diskFull();
    return c.json({ error: { code, message } } satisfies ErrorBody, status);
  }
  console.error(described(error));
  const body: ErrorBody = { error: { code: 'internal', message: 'Something went wrong.' } };
  return c.json(body, 500);
}

/**
 * An error for the log. Those of the file system are named by their code only: their message and their properties hold
 * the path, and with it an organisation's and a file's ID.
 */
function described(error: unknown): string {
  if (!(error instanceof Error)) return 'Something other than an error was thrown.';
  const { code, syscall, path } = error as NodeJS.ErrnoException;
  const what =
    path === undefined && syscall === undefined
      ? `${error.name}: ${error.message}`
      : `${code ?? error.name} (${syscall ?? 'file system'})`;
  const places = (error.stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
  const cause = error.cause === undefined ? [] : [`caused by ${described(error.cause)}`];
  return [what, ...places, ...cause].join('\n');
}

/** The JSON body of a request, checked. The error never repeats what was sent. */
export async function readBody<const S extends v.GenericSchema>(
  c: Context,
  schema: S,
): Promise<v.InferOutput<S>> {
  const body: unknown = await c.req.json().catch(() => undefined);
  const result = v.safeParse(schema, body);
  if (!result.success) {
    throw new ApiError(400, 'bad_request', 'The request does not have the expected form.');
  }
  return result.output;
}
