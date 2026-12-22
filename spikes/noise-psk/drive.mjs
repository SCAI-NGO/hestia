// SPDX-License-Identifier: Apache-2.0
// Plain JavaScript, so it also runs under the Node of Playwright's container.
import playwright from 'playwright';
export async function drive({ page: url, link }, names) {
  const all = [];
  for (const name of names) {
    const browser = await playwright[name].launch();
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.log(name, 'page error', e.message));
    await page.goto(url);
    await page.waitForFunction(() => 'suite' in globalThis);
    all.push([`${name} ${browser.version()}`, await page.evaluate((l) => globalThis.suite(l), link)]);
    await browser.close();
  }
  return all;
}
if (process.argv[2] === 'container') {
  const { readFileSync } = await import('node:fs');
  for (const [name, results] of await drive(JSON.parse(readFileSync('/tmp/spike-where.json', 'utf8')), process.argv.slice(3))) {
    console.log(`\n${name}: ${results.filter((r) => r.ok).length} of ${results.length}`);
    for (const r of results) console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${r.name}: ${r.note}`);
  }
}
