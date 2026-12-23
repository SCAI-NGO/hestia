// SPDX-License-Identifier: AGPL-3.0-only

// The tool as a person or an agent runs it: a process of its own, against a real server.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startThrowaway, type Throwaway } from './throwaway.ts';

const password = 'synthetic correct horse battery staple';
const account = { HESTIA_USERNAME: 'synthetic', HESTIA_PASSWORD: password };
const slow = 60_000;

let state: string;
beforeAll(() => {
  state = mkdtempSync(join(tmpdir(), 'hestia-probe-state-'));
});
afterAll(() => rmSync(state, { recursive: true, force: true }));

async function probe(args: readonly string[], env: Record<string, string> = {}) {
  const run = Bun.spawn([process.execPath, join(import.meta.dir, 'cli.ts'), ...args], {
    env: { PATH: process.env.PATH, XDG_STATE_HOME: state, ...env },
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err, code] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { out, err, code };
}

type Report = {
  ok: boolean;
  checks: { name: string; status: string; detail?: string }[];
  measurements: { name: string; count: number; p95Ms: number }[];
  serverSide: { route: string; count: number }[];
};

test(
  'needs nothing at all with --throwaway, and gives JSON alone on standard output',
  async () => {
    const { out, code } = await probe(['all', '--throwaway', '--json', '--seconds', '0.1']);
    const report: Report = JSON.parse(out);
    expect(report.checks.filter(({ status }) => status !== 'passed')).toEqual([]);
    expect(report).toMatchObject({ ok: true });
    expect(report.measurements.length).toBeGreaterThan(8);
    for (const { count, p95Ms } of report.measurements) {
      expect(count).toBeGreaterThan(0);
      expect(p95Ms).toBeGreaterThan(0);
    }
    expect(report.serverSide.map(({ route }) => route)).toContain('POST /api/v1/records/batch 200');
    expect(code).toBe(0);
  },
  slow,
);

describe('against a server that is running already', () => {
  let server: Throwaway;
  let at: string[];
  beforeAll(async () => {
    server = await startThrowaway();
    at = ['--server', server.address];
  });
  // `bun test` does not tell a process's exit handlers that it ends.
  afterAll(() => server.stop());

  test(
    'the whole chain: set up, check without a password, end the access',
    async () => {
      const early = await probe(['check', ...at]);
      expect(early.code).toBe(2);
      expect(early.err).toContain('Run "login" once');

      const setup = await probe(['setup', ...at], {
        ...account,
        HESTIA_SETUP_TOKEN: server.setupToken,
      });
      expect(setup.err).toBe('');
      expect(setup.code).toBe(0);

      const folder = join(state, 'hestia-probe');
      const files = readdirSync(folder);
      expect(files).toHaveLength(1);
      const file = join(folder, files[0] ?? '');
      expect(statSync(file).mode & 0o077).toBe(0);
      expect(readFileSync(file, 'utf8')).not.toContain(password);

      // Twice, since each run uses up the refresh token it finds.
      for (const only of ['written', 'renewed']) {
        const check = await probe(['check', ...at, '--json', '--only', only]);
        expect(JSON.parse(check.out)).toMatchObject({ ok: true });
        expect(check.code).toBe(0);
      }

      const { out } = await probe(['check', ...at, '--json', '--only', 'a wrong password']);
      expect((JSON.parse(out) as Report).checks[0]?.status).toBe('skipped');

      expect((await probe(['logout', ...at])).code).toBe(0);
      expect(readdirSync(folder)).toEqual([]);
      expect((await probe(['check', ...at])).code).toBe(2);
    },
    slow,
  );

  test(
    'the next run finds the vault of the last one again',
    async () => {
      for (const only of ['a second device', 'neither names nor content']) {
        const { out, err, code } = await probe(['check', ...at, '--json', '--only', only], account);
        expect(err).not.toContain('starting a new one');
        expect(JSON.parse(out)).toMatchObject({ ok: true, checks: [{ status: 'passed' }] });
        expect(code).toBe(0);
      }
    },
    slow,
  );

  test('a wrong password says so, and shows neither it nor a stack', async () => {
    const wrong = { ...account, HESTIA_PASSWORD: 'planted wrong password' };
    const { out, err, code } = await probe(['check', ...at, '--json'], wrong);
    expect(code).toBe(2);
    expect(JSON.parse(out)).toEqual({ ok: false, error: 'Username or password is wrong.' });
    expect(err).toBe('Username or password is wrong.\n');
  });

  test('two runs at once: the second says why it does not start', async () => {
    const lock = `${new URL(server.address).origin.replace(/[^\w.-]+/g, '_')}.lock`;
    writeFileSync(join(state, 'hestia-probe', lock), String(process.pid));
    const { err, code } = await probe(['check', ...at], account);
    expect(code).toBe(2);
    expect(err).toContain('Another run');
    rmSync(join(state, 'hestia-probe', lock));
  });
});

test(
  'a server that does something wrong fails the check that is about it, and no other',
  async () => {
    const server = await startThrowaway();
    // Between the tool and the server, and the only thing wrong is what it changes.
    const between = Bun.serve({
      port: 0,
      async fetch(request) {
        const { pathname, search } = new URL(request.url);
        const headers = new Headers(request.headers);
        if (headers.get('Origin') === between.url.origin) headers.set('Origin', server.address);
        const answer = await fetch(server.address + pathname + search, {
          method: request.method,
          headers,
          body: request.body,
        });
        const changed = new Headers(answer.headers);
        changed.delete('Content-Encoding');
        if (pathname === '/') changed.delete('X-Content-Type-Options');
        return new Response(answer.body, { status: answer.status, headers: changed });
      },
    });
    try {
      const { address } = server;
      await probe(['setup', '--server', address], {
        ...account,
        HESTIA_SETUP_TOKEN: server.setupToken,
      });
      // The access of `login`, moved to the other address: approving there would name the wrong issuer.
      const folder = join(state, 'hestia-probe');
      const name = (origin: string) => join(folder, `${origin.replace(/[^\w.-]+/g, '_')}.json`);
      writeFileSync(name(between.url.origin), readFileSync(name(address)));

      const { out, code } = await probe(['check', '--json', '--server', between.url.origin]);
      const failed = (JSON.parse(out) as Report).checks.filter(({ status }) => status === 'failed');
      expect(failed.map(({ detail }) => detail)).toEqual(['nosniff is missing']);
      expect(code).toBe(1);
    } finally {
      await between.stop(true);
      server.stop();
    }
  },
  slow,
);

test.each([
  [['check', '--server', 'http://hestia.example'], 'Not an address of a server'],
  [['check', '--throwaway', '--only', 'planted'], 'Nothing has "planted" in its name'],
  [['bench', '--throwaway', '--seconds', 'x'], '--seconds must be'],
  [['dance'], 'There is no command "dance"'],
  [['check', '--planted'], '--planted'],
  [[], 'hestia-probe setup'],
])('%p is refused with a reason', async (args, reason) => {
  const { err, code } = await probe(args as string[]);
  expect(err).toContain(reason);
  expect(code).toBe(2);
});
