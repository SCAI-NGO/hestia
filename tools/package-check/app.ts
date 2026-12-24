// SPDX-License-Identifier: AGPL-3.0-only

// An app in a repository of its own, as far as the types are concerned: every method once. package-check.sh compiles
// and bundles it against the packed file; it never runs.
import {
  createHestia,
  type Hestia,
  HestiaError,
  largestValue,
  limits,
  type OpenedRecord,
  readDeviceCode,
  shortestPassphrase,
  type TokenStore,
} from 'hestia-client';

export async function everything(store: TokenStore, file: Blob): Promise<unknown[]> {
  const hestia: Hestia = createHestia({
    server: 'https://hestia.example',
    app: { name: 'Notes', domain: 'example.notes' },
    scopes: ['records', 'blobs'],
    collections: ['notes'],
    store,
    linkWorker: () => new Worker(new URL('./worker.ts', import.meta.url)),
  });
  if ((await hestia.completeSignIn()) === 'declined') await hestia.signIn();
  const { vault, records, blobs } = hestia;
  const proof = { passphrase: 'synthetic correct horse' };
  if (proof.passphrase.length < shortestPassphrase) throw new RangeError();
  const state: 'none' | 'locked' | 'unlocked' = await vault.state();
  await vault.create(proof.passphrase);
  await vault.unlock(proof);
  await vault.changePassphrase(proof, 'synthetic other horse');
  if ((await vault.passkeysWork()) && !(await vault.hasPasskey())) {
    await vault.addPasskey(proof, 'Someone');
    await vault.unlock({ passkey: true });
    await vault.removePasskey();
  }
  await vault.restore(await vault.createRecoveryKey(proof), proof.passphrase);
  const { code, expiresAt, used, cancel } = await vault.createDeviceCode(proof);
  if (!(await used()) && expiresAt > 0) await cancel();
  await vault.join(code, proof.passphrase);
  await vault.removeOtherDevices(proof);
  const draft: unknown = await vault.open('draft', await vault.seal('draft', { text: '' }));

  const { results } = await records.write(
    [
      { collection: 'notes', key: 'one', base: 0, value: { text: 'one' } },
      { collection: 'notes', key: 'two', base: 7, seen: 9, deleted: true },
    ],
    { mode: 'each' },
  );
  const met = results.map((result) => (result.status === 'conflict' ? result.current : null));
  const got = await records.get([{ collection: 'notes', key: 'one' }]);
  const full = await records.changes({ since: 0 });
  const values = full.records.map((record: OpenedRecord) =>
    record.state === 'ok' ? record.value : record.collection,
  );
  const heads = await records.changes({ since: full.next, bodies: false });
  const known = (await records.idOf('notes', 'one')) === heads.records[0]?.id;

  const { id } = await blobs.upload('one', file, { onProgress: (sent) => sent });
  const part = await blobs.download(id, { start: 0, end: 10 });
  const days = (await blobs.list()).blobs.map(({ day }) => day);
  await blobs.delete(id);

  const home = await hestia.link.add('hestia-link:1.synthetic');
  const models = await hestia.services(['llm::ollama']);
  const answered = await models[0]?.fetch(`${models[0].url}/api/tags`);
  const socket = models[0] && new models[0].WebSocket(`${models[0].url}/socket`);
  socket?.close();
  await hestia.link.remove(home.id);
  const online = (await hestia.link.homes()).filter((home) => home.online).length;

  hestia.onChange(() => {})();
  vault.lock();
  await hestia.signOut().catch((error) => {
    if (error instanceof HestiaError && error.code === 'unreachable') return;
    throw error;
  });
  await vault.forget();
  const sizes = [largestValue, limits.batchItems];
  return [
    state,
    draft,
    met,
    got,
    values,
    known,
    part?.size,
    days,
    sizes,
    readDeviceCode(code),
    answered?.status,
    online,
  ];
}

// @ts-expect-error The types are there: this method is not.
type Missing = Hestia['envelopes'];

export type { Missing };
