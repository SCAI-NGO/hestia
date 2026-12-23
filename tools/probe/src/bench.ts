// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import type { App } from './app.ts';
import type { Connection } from './connection.ts';
import { download, remove, upload } from './files.ts';
import { collection, type Library, passphrase } from './library.ts';
import { round } from './metrics.ts';
import { content, idOf, Shelf } from './records.ts';
import { Signal } from './signal.ts';

export interface Measurement {
  readonly name: string;
  /** How many go on at the same time. */
  readonly parallel: number;
  readonly count: number;
  readonly perSecond: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly p99Ms: number;
  readonly maxMs: number;
}

export interface Load {
  readonly connection: Connection;
  readonly app: App;
  /** Devices that use the client library, if this run has the password. */
  readonly library: Library | undefined;
  /** How long each measurement goes on. */
  readonly seconds: number;
  readonly parallel: number;
}

interface Scenario {
  readonly name: string;
  readonly parallel?: boolean;
  /** Uses the client library, so its time includes encrypting. */
  readonly library?: boolean;
  /** Prepares it and returns what is measured, given the number of the worker. */
  readonly prepare: (tools: Tools) => Promise<(worker: number) => Promise<unknown>>;
}

interface Tools extends Load {
  readonly shelf: Shelf;
  readonly closing: (() => unknown)[];
}

/** The first records belong to the workers, ten to each; those from here on are what the reads find. */
const stock = 640;
const stocked = 200;
export const mostParallel = stock / 10;

const range = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);

const writeOne = async ({ shelf }: Tools) => {
  const body = content(1024);
  return (worker: number) => shelf.write([worker * 10], { body });
};
const readOne = async ({ shelf }: Tools) => {
  let turn = 0;
  return () => shelf.get([stock + (turn++ % stocked)]);
};

const fileBytes = 4 * 1024 * 1024;

async function storedFile({ app, closing }: Tools): Promise<string> {
  const id = idOf('bench file, read');
  await remove(app, id);
  closing.push(() => remove(app, id));
  await upload(app, id, randomBytes(fileBytes));
  return id;
}

const scenarios: readonly Scenario[] = [
  {
    name: 'smallest request (network and server at rest)',
    prepare:
      async ({ connection }) =>
      () =>
        connection.ask('/healthz').then((answer) => answer.text()),
  },
  { name: 'write 1 record of 1 KiB', prepare: writeOne },
  { name: 'write 1 record of 1 KiB, in parallel', parallel: true, prepare: writeOne },
  {
    name: 'write 10 records of 1 KiB in one batch',
    prepare: async ({ shelf }) => {
      const body = content(1024);
      return (worker) => shelf.write(range(worker * 10, 10), { body });
    },
  },
  {
    name: 'write 1 record of 1 MiB',
    prepare: async ({ shelf }) => {
      const body = content(1024 * 1024);
      return (worker) => shelf.write([worker * 10 + 1], { body });
    },
  },
  { name: 'read 1 record of 1 KiB', prepare: readOne },
  { name: 'read 1 record of 1 KiB, in parallel', parallel: true, prepare: readOne },
  {
    name: 'read 100 records of 1 KiB',
    prepare:
      async ({ shelf }) =>
      () =>
        shelf.get(range(stock, 100)),
  },
  {
    name: 'ask what is new, and nothing is',
    prepare: async ({ app, shelf }) => {
      const since = await shelf.write([0], { body: content(1024) });
      const path = `/records/changes?since=${since}&bodies=false`;
      return async () => (await app.ask(path)).text();
    },
  },
  {
    name: 'fetch 200 changes of 1 KiB',
    prepare: async ({ app, shelf }) => {
      const last = await shelf.write(range(stock, 100), { body: content(1024) });
      await shelf.write(range(stock + 100, 100), { body: content(1024) });
      const path = `/records/changes?since=${last - 100}`;
      return async () => (await app.ask(path)).text();
    },
  },
  {
    // Together, or a long measurement would fill the server's disk.
    name: 'store and delete a file of 4 MiB',
    prepare: async ({ app, closing }) => {
      const id = idOf('bench file, written');
      const bytes = randomBytes(fileBytes);
      await remove(app, id);
      closing.push(() => remove(app, id));
      return async () => {
        await upload(app, id, bytes);
        await remove(app, id);
      };
    },
  },
  {
    name: 'fetch a file of 4 MiB',
    prepare: async (tools) => {
      const id = await storedFile(tools);
      return () => download(tools.app, id);
    },
  },
  {
    name: 'fetch 64 KiB from the middle of a file',
    prepare: async (tools) => {
      const id = await storedFile(tools);
      const middle = fileBytes / 2;
      return () => download(tools.app, id, middle, middle + 64 * 1024 - 1);
    },
  },
  {
    name: 'from a write to the live signal on another device',
    prepare: async ({ connection, app, shelf, closing }) => {
      const signal = await Signal.open(connection, app);
      closing.push(() => signal.close());
      const body = content(1024);
      return async (worker) => signal.until(await shelf.write([worker * 10], { body }));
    },
  },
  {
    name: 'client library: unlock the vault with the passphrase',
    library: true,
    prepare: async (tools) => {
      const { vault } = await hestiaOf(tools);
      return async () => {
        vault.lock();
        await vault.unlock({ passphrase });
      };
    },
  },
  {
    name: 'client library: write 1 record of 1 KiB',
    library: true,
    prepare: async (tools) => {
      const { records } = await hestiaOf(tools);
      const key = 'measured';
      const [found] = (await records.get([{ collection, key }])).records;
      let base = found?.rev ?? 0;
      const value = content(768);
      return async () => {
        const [result] = (await records.write([{ collection, key, base, value }])).results;
        if (result?.status !== 'ok') throw new Error(`writing a record: ${result?.status}`);
        base = result.rev;
      };
    },
  },
  {
    name: 'client library: read 100 records of 1 KiB',
    library: true,
    prepare: async (tools) => {
      const { records } = await hestiaOf(tools);
      const refs = range(0, 100).map((n) => ({ collection, key: `measured ${n}` }));
      const found = (await records.get(refs)).records;
      const value = content(768);
      const items = refs.map((ref, n) => ({ ...ref, base: found[n]?.rev ?? 0, value }));
      const { results } = await records.write(items);
      if (results.some(({ status }) => status !== 'ok')) throw new Error('writing the records');
      return () => records.get(refs);
    },
  },
  {
    name: 'client library: store and delete a file of 4 MiB',
    library: true,
    prepare: async (tools) => {
      const { blobs } = await hestiaOf(tools);
      const file = new Blob([randomBytes(fileBytes)]);
      return async () => blobs.delete((await blobs.upload('measured, written', file)).id);
    },
  },
  {
    name: 'client library: fetch a file of 4 MiB',
    library: true,
    prepare: async (tools) => {
      const { blobs } = await hestiaOf(tools);
      const { id } = await blobs.upload('measured, read', new Blob([randomBytes(fileBytes)]));
      tools.closing.push(() => blobs.delete(id));
      return () => blobs.download(id);
    },
  },
];

async function hestiaOf({ library }: Tools) {
  if (!library) throw new Error('the client library needs the password');
  return (await library.first()).hestia;
}

export const scenarioNames = scenarios.map(({ name }) => name);

/** Runs the scenarios whose names `wanted` lets through, one after another. */
export async function measure(
  load: Load,
  wanted: (name: string) => boolean,
  done: (measurement: Measurement) => void,
): Promise<Measurement[]> {
  const shelf = new Shelf(load.app, 'bench');
  const measurements: Measurement[] = [];
  await shelf.open(stock + stocked);
  try {
    for (const from of [stock, stock + 100]) {
      await shelf.write(range(from, 100), { body: content(1024) });
    }
    for (const { name, parallel, library, prepare } of scenarios) {
      if (!wanted(name) || (library && !load.library)) continue;
      const closing: (() => unknown)[] = [];
      try {
        const work = await prepare({ ...load, shelf, closing });
        const workers = parallel ? load.parallel : 1;
        const measurement = { name, ...(await run(work, workers, load.seconds)) };
        measurements.push(measurement);
        done(measurement);
      } finally {
        for (const close of closing) await close();
      }
    }
  } finally {
    await shelf.clear();
  }
  return measurements;
}

async function run(
  work: (worker: number) => Promise<unknown>,
  parallel: number,
  seconds: number,
): Promise<Omit<Measurement, 'name'>> {
  const workers = range(0, parallel);
  // Not counted: the first ones open connections and warm up the code.
  await Promise.all(workers.map(async (worker) => work(worker)));
  const times: number[] = [];
  const start = performance.now();
  const end = start + seconds * 1000;
  await Promise.all(
    workers.map(async (worker) => {
      do {
        const before = performance.now();
        await work(worker);
        times.push(performance.now() - before);
      } while (performance.now() < end);
    }),
  );
  return { parallel, ...summarise(times, performance.now() - start) };
}

/** `times` and `tookMs` in milliseconds. */
export function summarise(times: readonly number[], tookMs: number) {
  const sorted = [...times].sort((a, b) => a - b);
  // The smallest time that at least this share of all did not exceed.
  const at = (share: number) => round(sorted[Math.ceil(sorted.length * share) - 1] ?? 0);
  return {
    count: sorted.length,
    perSecond: round((sorted.length / tookMs) * 1000),
    p50Ms: at(0.5),
    p95Ms: at(0.95),
    p99Ms: at(0.99),
    maxMs: at(1),
  };
}
