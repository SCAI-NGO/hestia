// SPDX-License-Identifier: Apache-2.0
// bun run.ts bun | browsers [chromium firefox webkit] | serve (for browsers in a container)
import { sidecar } from './sidecar.ts';
import { suite } from './suite.ts';
import { mcp, mock } from './upstreams.ts';

const [mode, ...names] = process.argv.slice(2);
const link = sidecar({ mock: mock().url, mcp: mcp().url, ollama: process.env.OLLAMA ?? 'http://127.0.0.1:11434' });
const show = (where: string, results: Awaited<ReturnType<typeof suite>>) => {
  console.log(`\n${where}: ${results.filter((r) => r.ok).length} of ${results.length}`);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}: ${r.note}`);
};
if (mode === 'bun') show(`Bun ${Bun.version}`, await suite(link.url));
else {
  const built = await Bun.build({ entrypoints: ['browser.ts'], target: 'browser' });
  if (!built.success) throw new AggregateError(built.logs);
  const js = await built.outputs[0]!.text();
  const page = Bun.serve({ port: 0, fetch: (r) => new URL(r.url).pathname === '/s.js' ? new Response(js, { headers: { 'content-type': 'text/javascript' } }) : new Response('<!doctype html><script type="module" src="/s.js"></script>', { headers: { 'content-type': 'text/html' } }) });
  const where = { page: `http://127.0.0.1:${page.port}/`, link: link.url };
  if (mode === 'serve') {
    await Bun.write('/tmp/spike-where.json', JSON.stringify(where));
    await new Promise(() => {});
  }
  const { drive } = await import('./drive.mjs');
  for (const [name, results] of await drive(where, names.length ? names : ['chromium'])) show(name, results);
}
process.exit(0);
