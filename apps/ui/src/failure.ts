// SPDX-License-Identifier: AGPL-3.0-only
import i18next from 'i18next';
import { Failure } from './request.ts';

/** The text under a key the compiler cannot know, since it is made of a server's code. */
const say = (key: string): string | undefined =>
  i18next.exists(key) ? String(i18next.t(key as never)) : undefined;

/**
 * What to tell the person, in their language: the servers speak English, and the code says which text it is. An error
 * nobody expected goes to the console, as its message is not for them.
 */
export function asFailure(error: unknown): Failure {
  const isKnown = error instanceof Failure;
  if (!isKnown) console.error(error);
  const { code, message } = isKnown ? error : new Failure('internal', '');
  return new Failure(code, say(`errors.${code}`) ?? say(`ui.errors.${code}`) ?? message);
}
