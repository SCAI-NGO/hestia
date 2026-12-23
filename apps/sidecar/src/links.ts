// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { anyTarget, fromBase64Url, writeLinkCode } from 'hestia-protocol';
import { enrol } from './line.ts';
import type { LinkEntry, Store } from './store.ts';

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
    throw new Refused('name_taken', `There is one named "${name}" already.`);
  }
  return name;
}

/** Lets one more app in. The code holds its key, and there is no other way to see it again. */
export function addLink(store: Store, typed: string, services: readonly string[]): string {
  const { home, links, services: known } = store.content;
  if (!home) throw new Refused('no_home', 'Connect this program with Hestia first.');
  const name = nameOf(typed, links);
  const chosen = known.filter(({ id }) => services.includes(id)).map(({ id }) => id);
  const [linkId, key] = [randomBytes(16), randomBytes(32)];
  const link = {
    id: linkId.toString('base64url'),
    name,
    key: key.toString('base64url'),
    services: chosen,
    targets: [],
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

const change = (store: Store, id: string, edit: (link: LinkEntry) => LinkEntry['targets']) => {
  const { links } = store.content;
  store.update({
    links: links.map((link) => (link.id === id ? { ...link, targets: edit(link) } : link)),
  });
};

/** An app asks for an address. Nothing happens until somebody answers. */
export function askForTarget(store: Store, link: string, origin: string): void {
  change(store, link, ({ targets }) => [...targets, { origin, approved: false }]);
}

/** Only what an app waits for, or everything, so that nobody approves what they were not shown. */
export function approveTarget(store: Store, id: string, origin: string): void {
  const link = store.content.links.find((link) => link.id === id);
  const waits = link?.targets.some((target) => target.origin === origin);
  if (!link || (!waits && origin !== anyTarget)) {
    throw new Refused('not_found', 'No app is waiting for this address any more.');
  }
  change(store, id, ({ targets }) => [
    ...targets.filter((target) => target.origin !== origin),
    { origin, approved: true },
  ]);
}

/** Refuses what waits, and takes back what was approved. */
export function endTarget(store: Store, id: string, origin: string): void {
  change(store, id, ({ targets }) => targets.filter((target) => target.origin !== origin));
}
