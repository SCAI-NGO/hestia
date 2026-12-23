#!/usr/bin/env bun
// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import { Discovery } from 'hestia-protocol';
import { Account, type Credentials } from './account.ts';
import { App, origin } from './app.ts';
import { type Measurement, measure, mostParallel, scenarioNames } from './bench.ts';
import { type Check, checks, type Subject, shelfSize } from './checks.ts';
import { Connection, Problem, Refused } from './connection.ts';
import { Memory } from './kept.ts';
import { Library } from './library.ts';
import { between, readMetrics, type ServerSide } from './metrics.ts';
import { Shelf } from './records.ts';
import { startThrowaway } from './throwaway.ts';

const help = `Checks a running Hestia and measures it. Made-up data only, in an app domain of its own.

  hestia-probe setup    claim a new server: creates its account, then does what login does
  hestia-probe login    sign in once; later runs need no password
  hestia-probe check    try every function
  hestia-probe bench    measure how fast they are
  hestia-probe all      check, then bench
  hestia-probe logout   end the access of login

  --server <address>    default: HESTIA_SERVER, or http://localhost:8080
  --throwaway           start an empty Hestia from this repository instead, and remove it afterwards
  --metrics <address>   Hestia's metrics, such as http://127.0.0.1:9464/metrics; default: HESTIA_METRICS
  --only <text>         only what has this in its name
  --seconds <n>         how long to measure each function (default 3)
  --parallel <n>        how many at once where it says "in parallel" (default 8, at most ${mostParallel})
  --json                the result as JSON on standard output; progress goes to standard error
  --help

Names and secrets come from the environment, never from the command line, where other programs could read them:
  HESTIA_USERNAME, HESTIA_PASSWORD   for setup and login; with them, check also tries what needs a password
  HESTIA_SETUP_TOKEN                 for setup; the server prints it when it starts
In a terminal, setup and login ask for what is missing.

Exit codes: 0 all is well, 1 a check failed, 2 it could not run (wrong use, no access, server not there).
`;

const domain = 'hestia.probe';

interface Result {
  readonly name: string;
  readonly status: 'passed' | 'failed' | 'skipped';
  readonly ms: number;
  readonly detail?: string;
}

interface Report {
  readonly ok: boolean;
  readonly server: { readonly address: string; readonly version: string };
  readonly startedAt: string;
  readonly checks: readonly Result[];
  readonly measurements: readonly Measurement[];
  /** Hestia's own view of the measurements, if it was asked for its metrics. */
  readonly serverSide: readonly ServerSide[];
}

const { values, positionals } = readArguments();
/** With --json, standard output is for the result alone. */
const say = (text: string) => (values.json ? console.error(text) : console.log(text));

// So that what waits for the end of the process is cleaned up as well.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => process.exit(2));

function readArguments() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        server: { type: 'string' },
        throwaway: { type: 'boolean', default: false },
        metrics: { type: 'string' },
        only: { type: 'string', default: '' },
        seconds: { type: 'string', default: '3' },
        parallel: { type: 'string', default: '8' },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${help}`);
    process.exit(2);
  }
}

async function main(): Promise<number> {
  const [command, ...more] = positionals;
  if (values.help) {
    console.log(help);
    return 0;
  }
  if (!command || more.length > 0) throw new Problem(help);
  if (command === 'check' || command === 'bench' || command === 'all') return test(command);
  if (values.throwaway) throw new Problem('--throwaway goes with check, bench and all.');

  const { connection, memory } = serverAt(addressGiven());
  if (command === 'setup' || command === 'login') {
    const token = command === 'setup' ? await secret('HESTIA_SETUP_TOKEN', 'Setup token') : '';
    const credentials = {
      username: await open('HESTIA_USERNAME', 'Username'),
      password: await secret('HESTIA_PASSWORD', 'Password'),
    };
    // Asked for at once and forgotten at the end: only the app's access stays.
    const account =
      command === 'setup'
        ? await Account.create(connection, token, credentials)
        : await Account.signIn(connection, credentials);
    try {
      // Not two of them: the earlier one would live on unseen.
      await account.removeApp({ origin, domain }).catch(ignoreRefusal);
      await App.connect(connection, account, domain, memory.write);
    } finally {
      await account.signOut();
    }
    return finish(
      `Signed in at ${connection.origin}. "check", "bench" and "all" work from now on.`,
    );
  }
  if (command === 'logout') {
    const kept = memory.read();
    if (!kept) return finish('There was no access to end.');
    const app = await App.resume(connection, kept, memory.write).catch(ignoreRefusal);
    await app?.disconnect();
    memory.forget();
    return finish('The access has ended.');
  }
  throw new Problem(`There is no command "${command}".\n\n${help}`);
}

function finish(text: string): number {
  say(text);
  if (values.json) console.log(JSON.stringify({ ok: true }));
  return 0;
}

function ignoreRefusal(error: unknown): undefined {
  if (!(error instanceof Refused)) throw error;
}

const addressGiven = () => values.server ?? (process.env.HESTIA_SERVER || 'http://localhost:8080');

function serverAt(address: string) {
  const connection = new Connection(address, say);
  const memory = new Memory(connection.origin);
  memory.lock();
  return { connection, memory };
}

async function test(command: 'check' | 'bench' | 'all'): Promise<number> {
  const seconds = number('seconds', 0.1, 600);
  const parallel = Math.floor(number('parallel', 1, mostParallel));
  const wanted = (name: string) => name.toLowerCase().includes(values.only.toLowerCase());
  const names = [
    ...(command === 'bench' ? [] : checks.map(({ name }) => name)),
    ...(command === 'check' ? [] : scenarioNames),
  ];
  if (!names.some(wanted)) {
    throw new Problem(`Nothing has "${values.only}" in its name. There is:\n${names.join('\n')}`);
  }

  const { connection, metricsUrl, account, credentials, app, leave } = await enter();
  const library = account && new Library(connection, account, app, say);
  try {
    const startedAt = new Date().toISOString();
    const { version } = await connection.read(Discovery, '/.well-known/hestia');
    say(`Hestia ${version} at ${connection.origin}`);

    const results: Result[] = [];
    if (command !== 'bench') {
      say('');
      const shelf = new Shelf(app, 'check');
      await shelf.open(shelfSize);
      const subject = { connection, app, shelf, account, credentials, library, metricsUrl };
      try {
        for (const check of checks.filter(({ name }) => wanted(name))) {
          const result = await attempt(check, subject);
          results.push(result);
          say(asLine(result));
        }
      } finally {
        await shelf.clear();
      }
    }

    let measurements: Measurement[] = [];
    let serverSide: ServerSide[] = [];
    if (command !== 'check') {
      say(`\n${row(['per second', 'median', '95 %', '99 %', 'longest'])}  milliseconds`);
      const before = metricsUrl ? await readMetrics(metricsUrl) : undefined;
      measurements = await measure({ connection, app, library, seconds, parallel }, wanted, (m) =>
        say(`${row([m.perSecond, m.p50Ms, m.p95Ms, m.p99Ms, m.maxMs])}  ${m.name}`),
      );
      if (!library) say('Not measured without a password: what uses the client library.');
      if (before && metricsUrl) {
        serverSide = between(before, await readMetrics(metricsUrl));
        say(`\nInside the server\n${row(['requests', 'mean', '95 % below'])}  milliseconds`);
        for (const { route, count, meanMs, p95BelowMs } of serverSide) {
          say(`${row([count, meanMs, p95BelowMs ?? 'over'])}  ${route}`);
        }
      }
    }

    const failed = results.filter(({ status }) => status === 'failed').length;
    if (results.length > 0) {
      const passed = results.filter(({ status }) => status === 'passed').length;
      const skipped = results.length - passed - failed;
      say(`\n${passed} passed, ${failed} failed, ${skipped} skipped`);
    }
    const report: Report = {
      ok: failed === 0,
      server: { address: connection.origin, version },
      startedAt,
      checks: results,
      measurements,
      serverSide,
    };
    if (values.json) console.log(JSON.stringify(report, null, 2));
    return failed === 0 ? 0 : 1;
  } finally {
    await library?.leave();
    await leave();
  }
}

/** Gets an access: from a server of its own, with the password, or as `login` has left it. */
async function enter() {
  if (values.throwaway) {
    if (values.server || values.metrics) {
      throw new Problem('--throwaway starts its own server: leave out --server and --metrics.');
    }
    const { address, metricsUrl, setupToken } = await startThrowaway();
    const connection = new Connection(address, say);
    const credentials = { username: 'probe', password: randomBytes(24).toString('base64url') };
    const account = await Account.create(connection, setupToken, credentials);
    const app = await App.connect(connection, account, domain);
    return { connection, metricsUrl, account, credentials, app, leave: async () => {} };
  }

  const { connection, memory } = serverAt(addressGiven());
  const metricsUrl = values.metrics ?? (process.env.HESTIA_METRICS || undefined);
  const { HESTIA_USERNAME: username, HESTIA_PASSWORD: password } = process.env;
  if (username && password) {
    const credentials: Credentials = { username, password };
    const account = await Account.signIn(connection, credentials);
    const app = await App.connect(connection, account, domain);
    const leave = async () => {
      await app.disconnect();
      await account.signOut();
    };
    return { connection, metricsUrl, account, credentials, app, leave };
  }

  const kept = memory.read();
  const app = kept && (await App.resume(connection, kept, memory.write).catch(ignoreRefusal));
  if (!app) {
    throw new Problem(
      `No access to ${connection.origin}. Run "login" once, or set HESTIA_USERNAME and HESTIA_PASSWORD.`,
    );
  }
  const none = { account: undefined, credentials: undefined };
  return { connection, metricsUrl, ...none, app, leave: async () => {} };
}

async function attempt({ name, needs, run }: Check, subject: Subject): Promise<Result> {
  if (needs === 'password' && !subject.account) {
    return { name, status: 'skipped', ms: 0, detail: 'needs HESTIA_USERNAME and HESTIA_PASSWORD' };
  }
  if (needs === 'metrics' && !subject.metricsUrl) {
    return { name, status: 'skipped', ms: 0, detail: 'needs --metrics' };
  }
  const start = performance.now();
  const took = () => Math.round(performance.now() - start);
  try {
    const detail = await run(subject);
    return { name, status: 'passed', ms: took(), ...(detail && { detail }) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { name, status: 'failed', ms: took(), detail };
  }
}

function asLine({ name, status, detail }: Result): string {
  const mark = { passed: 'ok      ', failed: 'FAILED  ', skipped: 'skipped ' }[status];
  return `${mark}${name}${detail ? ` (${detail})` : ''}`;
}

const row = (cells: readonly (string | number)[]) =>
  cells.map((cell) => String(cell).padStart(11)).join('');

function number(name: 'seconds' | 'parallel', least: number, most: number): number {
  const value = Number(values[name]);
  if (value >= least && value <= most) return value;
  throw new Problem(`--${name} must be a number from ${least} to ${most}.`);
}

async function open(variable: string, label: string): Promise<string> {
  const given = process.env[variable] || (process.stdin.isTTY && prompt(`${label}:`));
  if (given) return given;
  throw new Problem(`Set ${variable} in the environment.`);
}

/** Asks without showing what is typed. */
async function secret(variable: string, label: string): Promise<string> {
  if (process.env[variable] || !process.stdin.isTTY) return open(variable, label);
  const echo = (mode: string) => Bun.spawnSync(['stty', mode], { stdin: 'inherit' });
  echo('-echo');
  try {
    return await open(variable, label);
  } finally {
    echo('echo');
    console.error();
  }
}

// Last, once everything above is there.
try {
  process.exit(await main());
} catch (error) {
  // Messages name what was asked, never a token or a password.
  const expected = error instanceof Problem || error instanceof Refused;
  const message = error instanceof Error ? error.message : String(error);
  console.error(expected ? message : `Unexpected: ${message}`);
  if (values.json) console.log(JSON.stringify({ ok: false, error: message }));
  process.exit(2);
}
