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
  console.error(error);
  const body: ErrorBody = { error: { code: 'internal', message: 'Something went wrong.' } };
  return c.json(body, 500);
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
