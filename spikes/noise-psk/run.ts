// SPDX-License-Identifier: Apache-2.0
// bun run.ts bun | serve
const snow = Bun.file('snow-wasm/pkg/snow_wasm_bg.wasm');
if (process.argv[2] === 'bun') {
  const { suite } = await import('./suite.ts');
  const results = await suite(await snow.arrayBuffer());
  console.log(`\nBun ${Bun.version}: ${results.filter((r) => r.ok).length} of ${results.length}`);
  for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}: ${r.note}`);
  process.exit(0);
}
const built = await Bun.build({ entrypoints: ['browser.ts'], target: 'browser' });
const js = await built.outputs[0]!.text();
const noiseC = Bun.file('node_modules/noise-c.wasm/src/noise-c.wasm');
// A strict policy: WebAssembly allowed, eval not.
const csp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'";
const page = Bun.serve({
  port: 0,
  fetch(r) {
    const path = new URL(r.url).pathname;
    if (path === '/s.js') return new Response(js, { headers: { 'content-type': 'text/javascript' } });
    if (path === '/snow.wasm') return new Response(snow);
    if (path === '/noise-c.wasm') return new Response(noiseC);
    return new Response('<!doctype html><script type="module" src="/s.js"></script>', { headers: { 'content-type': 'text/html', 'content-security-policy': csp } });
  },
});
await Bun.write('/tmp/spike-where.json', JSON.stringify({ page: `http://127.0.0.1:${page.port}/` }));
