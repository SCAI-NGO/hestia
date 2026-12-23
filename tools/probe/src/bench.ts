// SPDX-License-Identifier: AGPL-3.0-only
import type { App } from './app.ts';
import type { Connection } from './connection.ts';
import { round } from './metrics.ts';
import { content, Shelf } from './records.ts';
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
  /** How long each measurement goes on. */
  readonly seconds: number;
  readonly parallel: number;
}

interface Scenario {
  readonly name: string;
  readonly parallel?: boolean;
  /** Prepares it and returns what is measured, given the number of the worker. */
  readonly prepare: (tools: Tools) => Promise<(worker: number) => Promise<unknown>>;
}

interface Tools extends Load {
  readonly shelf: Shelf;
  readonly closing: (() => void)[];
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
    name: 'from a write to the live signal on another device',
    prepare: async ({ connection, app, shelf, closing }) => {
      const signal = await Signal.open(connection, app);
      closing.push(() => signal.close());
      const body = content(1024);
      return async (worker) => signal.until(await shelf.write([worker * 10], { body }));
    },
  },
];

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
    for (const { name, parallel, prepare } of scenarios) {
      if (!wanted(name)) continue;
      const closing: (() => void)[] = [];
      try {
        const work = await prepare({ ...load, shelf, closing });
        const workers = parallel ? load.parallel : 1;
        const measurement = { name, ...(await run(work, workers, load.seconds)) };
        measurements.push(measurement);
        done(measurement);
      } finally {
        for (const close of closing) close();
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
