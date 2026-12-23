// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { fromBase64Url, writeLinkCode } from 'hestia-protocol';
import { enrol } from './line.ts';
import type { Store } from './store.ts';

/** What cannot be done, in words for the person. */
export class Refused extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** A name as people type it, or a refusal. `others` are those already taken. */
export function nameOf(typed: string, others: readonly { name: string }[]): string {
  const name = typed.trim();
  if (!name || name.length > 60) {
    throw new Refused('bad_name', 'Give it a name of at most 60 characters.');
  }
  if (others.some((other) => other.name === name)) {
    throw new Refused('bad_name', `There is one named "${name}" already.`);
  }
  return name;
}

/** Lets one more app in. The code holds its key, and there is no other way to see it again. */
export function addLink(store: Store, typed: string, services: readonly string[]): string {
  const { home, links, services: known } = store.content;
  if (!home) throw new Refused('no_home', 'Connect this program with Hestia first.');
  const name = nameOf(typed, links);
  const chosen = known.filter(({ id }) => services.includes(id)).map(({ id }) => id);
  if (chosen.length === 0) {
    throw new Refused('no_services', 'Choose at least one service that the app may use.');
  }
  const [linkId, key] = [randomBytes(16), randomBytes(32)];
  const link = {
    id: linkId.toString('base64url'),
    name,
    key: key.toString('base64url'),
    services: chosen,
  };
  store.update({ links: [...links, link] });
  return writeLinkCode({ homeId: fromBase64Url(home.id) ?? new Uint8Array(), linkId, key });
}

/** Trades the code from Hestia for this program's credential. */
export async function connect(store: Store, code: string): Promise<void> {
  const refuse = () => {
    if (!store.content.home) return;
    throw new Refused(
      'has_home',
      'This program is connected already. End that connection first to use another.',
    );
  };
  refuse();
  const home = await enrol(code);
  refuse();
  // Links belong to one home: those of an earlier one lead nowhere.
  store.update({ home, links: [] });
}
