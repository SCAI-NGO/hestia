// SPDX-License-Identifier: AGPL-3.0-only

// An app uses services at the person's home: the real server and relay, the real program at home, the real SDK, and
// the official libraries of OpenAI, Ollama and MCP. Only the services themselves are made up (home/services.ts).
import type { Browser, Page } from '@playwright/test';
import { Home, openPages } from './home.ts';
import { holds, type Stack } from './stack.ts';
import {
  test as base,
  expect,
  expectPage,
  expectStatus,
  marked,
  passphrase,
  setUp,
} from './testing.ts';

const test = base.extend<{ home: Home }>({
  relay: true,
  // biome-ignore lint/correctness/noEmptyPattern: Playwright wants a pattern here.
  home: async ({}, use, { parallelIndex }) => {
    const home = await Home.start(parallelIndex);
    await use(home);
    await home.stop();
  },
});

const password = 'synthetic horse at home';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The person makes a home link in Hestia, sets up the program at home and connects the two. Returns its pages. */
async function connectHome(page: Page, browser: Browser, stack: Stack, home: Home) {
  await setUp(page, stack);
  await button(page, 'Add a home link').click();
  await page.getByLabel('Name of the computer').fill('Attic');
  await button(page, 'Make a code').click();
  const code = await page.getByText(/^hestia-home:/).innerText();

  const pages = await openPages(browser, home);
  await pages.getByLabel('Setup code').fill(await home.setupCode());
  await pages.getByLabel('Password', { exact: true }).fill(password);
  await pages.getByLabel('Password again').fill(password);
  await button(pages, 'Set up').click();
  await pages.getByLabel('Code from Hestia').fill(code);
  await button(pages, 'Connect').click();
  await expect(pages.getByText('Connected', { exact: true })).toBeVisible();
  return pages;
}

async function addService(pages: Page, kind: string, name: string, address: string) {
  await button(pages, 'Add a service').click();
  await pages.getByLabel('Kind').selectOption({ label: kind });
  await pages.getByLabel('Name', { exact: true }).fill(name);
  await pages.getByLabel('Address').fill(address);
  await button(pages, 'Save').click();
  await expect(pages.getByRole('button', { name: `Test ${name}` })).toBeVisible();
}

/** Has the program at home test the service. */
async function expectAnswer(pages: Page, name: string, says: string) {
  await button(pages, `Test ${name}`).click();
  await expect(pages.getByRole('status').filter({ hasText: says })).toHaveCount(1);
  // The next service may say the same.
  await pages.reload();
}

/** What the program at home shows for the app: the text below the QR code. */
async function codeFor(pages: Page, app: string, services: string[]): Promise<string> {
  await button(pages, 'Link an app').click();
  await pages.getByLabel('Name of the app').fill(app);
  for (const name of services) await pages.getByLabel(name, { exact: true }).check();
  await button(pages, 'Make a code').click();
  await expect(pages.getByRole('img', { name: 'QR code' })).toBeVisible();
  const code = await pages.getByText(/^hestia-link:/).innerText();
  await button(pages, 'Done').click();
  return code;
}

/** Opens the app, lets it in at Hestia and gives it a vault. */
async function openApp(page: Page, stack: Stack, home: Home, path = '/') {
  await page.goto(`${home.app}${path}?server=${encodeURIComponent(stack.url)}`);
  await page.evaluate(() => void window.app.hestia.signIn());
  await expectPage(page, 'Let this app in?');
  await expect(page.getByText('See the names of your home links')).toBeVisible();
  await button(page, 'Allow').click();
  await page.waitForURL(`${home.app}/**`);
  await page.waitForFunction(() => window.app !== undefined);
  await page.evaluate(async (passphrase) => {
    await window.app.signedIn;
    await window.app.hestia.vault.create(passphrase);
  }, passphrase);
}

const link = (page: Page, code: string) =>
  page.evaluate(async (code) => (await window.app.hestia.link.add(code)).name, code);

/** Runs one of home/clients.ts with the service called `name`. */
const check = (page: Page, checkName: 'openai' | 'ollama' | 'plain', name: string) =>
  page.evaluate(
    async ([checkName, name]) => {
      const service = (await window.app.hestia.services()).find((service) => service.name === name);
      if (!service) throw new Error(`${name} is not offered`);
      await window.app.checks[checkName](service);
    },
    [checkName, name] as const,
  );

test('the libraries of OpenAI and Ollama, and an app’s own requests, work through the link', async ({
  page,
  browser,
  stack,
  home,
}) => {
  const pages = await connectHome(page, browser, stack, home);
  await addService(pages, 'Ollama', 'Ollama', home.ollama);
  await addService(pages, 'OpenAI-compatible, such as vLLM', 'Models', home.ollama);
  await expectAnswer(pages, 'Ollama', 'Ollama 0.0.0-synthetic answers.');
  await expectAnswer(pages, 'Models', 'It answers and offers 1 model.');
  await openApp(page, stack, home);
  expect(await link(page, await codeFor(pages, 'Lamps', ['Ollama', 'Models']))).toBe('Attic');

  await check(page, 'ollama', 'Ollama');
  await check(page, 'openai', 'Models');
  await check(page, 'plain', 'Ollama');
  await expect(pages.getByText(/^In use now, \d/)).toBeVisible();
});

test('all of it works on a page without WebAssembly, where a worker does the encryption', async ({
  page,
  browser,
  stack,
  home,
  problems,
}) => {
  const pages = await connectHome(page, browser, stack, home);
  await addService(pages, 'Ollama', 'Ollama', home.ollama);
  await addService(pages, 'OpenAI-compatible, such as vLLM', 'Models', home.ollama);
  await openApp(page, stack, home, '/strict');
  expect(await link(page, await codeFor(pages, 'Lamps', ['Ollama', 'Models']))).toBe('Attic');
  await check(page, 'ollama', 'Ollama');
  await check(page, 'openai', 'Models');
  await check(page, 'plain', 'Ollama');
  expect(problems).toEqual([]);

  // The policy holds: the page itself can do neither.
  const refused = await page.evaluate(async () => {
    const tried = await Promise.allSettled([
      WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)),
      (async () => new Worker('/worker.js', { type: 'module' }))(),
    ]);
    // Browsers report both in their own time. Then the last word, so that the test knows when it has heard all.
    setTimeout(() => console.error('that was meant'), 300);
    const [wasm, worker] = tried.map(({ status }) => status === 'rejected');
    return { wasm, worker: worker || !window.trustedTypes };
  });
  expect(refused).toEqual({ wasm: true, worker: true });
  await expect.poll(() => problems.at(-1)).toContain('that was meant');
  problems.length = 0;
});

test('the libraries of MCP work through the link', async ({ page, browser, stack, home }) => {
  const pages = await connectHome(page, browser, stack, home);
  await addService(pages, 'MCP server', 'Tools', `${home.mcp}/mcp`);
  await addService(pages, 'MCP server', 'Modern tools', `${home.mcp}/modern`);
  await expectAnswer(pages, 'Tools', 'The MCP server "synthetic-home" answers.');
  await expectAnswer(pages, 'Modern tools', 'The MCP server "synthetic-home" answers.');
  await openApp(page, stack, home);
  await link(page, await codeFor(pages, 'Lamps', ['Tools', 'Modern tools']));

  await page.evaluate(async () => {
    const services = await window.app.hestia.services(['mcp::http']);
    if (services.length !== 2) throw new Error(`${services.length} services`);
    for (const service of services) {
      await window.app.checks.mcp(service, service.name === 'Modern tools');
    }
  });
  const seen = async (): Promise<string[]> => (await fetch(`${home.mcp}/seen`)).json();
  await expect
    .poll(async () => (await seen()).toSorted())
    .toEqual(['session closed', 'slow cancelled', 'slow cancelled']);

  const announcing = setInterval(() => void fetch(`${home.mcp}/announce`).catch(() => {}), 100);
  try {
    await page.evaluate(async () => {
      const services = await window.app.hestia.services(['mcp::http']);
      const tools = services.find(({ name }) => name === 'Tools');
      if (tools) await window.app.checks.mcpFirst(tools);
    });
  } finally {
    clearInterval(announcing);
  }
});

test('Hestia passes on what it cannot read, and writes none of it down', async ({
  page,
  browser,
  stack,
  home,
  sent,
}) => {
  const question = marked('A synthetic question');
  const pages = await connectHome(page, browser, stack, home);
  await addService(pages, 'Ollama', 'Ollama', home.ollama);
  await openApp(page, stack, home);
  const code = await codeFor(pages, 'Lamps', ['Ollama']);
  await link(page, code);
  const answer = await page.evaluate(async (prompt) => {
    const [service] = await window.app.hestia.services(['llm::ollama']);
    if (!service) throw new Error('Nothing is offered.');
    const answer = await service.fetch(`${service.url}/api/generate?why=${prompt}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'synthetic:1b', prompt }),
    });
    return (await answer.json()).response;
  }, question);
  expect(answer).toBe(`You said: ${question}`);

  // The search works: the relay's own words are there.
  expect(holds(stack.relayed, '{"ok":true}')).toBe(true);
  const secrets = [question, 'You said', '/api/generate', ...code.split(/[:.]/).slice(-1)];
  for (const secret of secrets) {
    expect(holds(stack.relayed, secret), secret).toBe(false);
    expect(stack.find(secret), secret).toEqual([]);
    expect(home.output, secret).not.toContain(secret);
    expect(sent.join('\n'), secret).not.toContain(secret);
  }
});

test('addresses on the internet are called by Hestia or by the home, as each call says', async ({
  page,
  browser,
  stack,
  home,
  sent,
  problems,
}) => {
  const target = home.ollama.replace('http://localhost', 'https://api.synthetic.example');
  const pages = await connectHome(page, browser, stack, home);
  await openApp(page, stack, home);
  const question = marked('A synthetic question');
  /** The answer in its pieces, or why there is none. */
  const call = (route: string) =>
    page.evaluate(
      async ([target, prompt, route]) => {
        const { proxy } = window.app.hestia;
        try {
          const answer = await proxy.via(route).fetch(`${target}/api/chat?why=${prompt}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer its-own' },
            body: JSON.stringify({ model: 'synthetic:1b', prompt, stream: true }),
          });
          const pieces: number[] = [];
          for (const reader = answer.body?.getReader(); ; ) {
            const next = await reader?.read();
            if (!next || next.done) return pieces.length > 5 ? 'in pieces' : 'at once';
            pieces.push(next.value.length);
          }
        } catch (error) {
          return (error as { cause?: { code?: string } }).cause?.code ?? String(error);
        }
      },
      [target, question, route] as const,
    );
  const ask = (route: string) =>
    page.evaluate(([target, route]) => window.app.hestia.proxy.via(route).ask(target), [
      target,
      route,
    ] as const);
  const throughHestia = () => sent.filter((request) => /\/api\/v1\/proxy /.test(request)).length;

  expect(await call('hestia')).toBe('target_not_approved');
  expect(await ask('hestia')).toBe('waiting');
  const account = await page.context().newPage();
  await account.goto(stack.url);
  await account.getByRole('button', { name: `Allow ${target}` }).click();
  await expect(account.getByRole('button', { name: `Remove ${target}` })).toBeVisible();
  expect(await call('hestia')).toBe('in pieces');
  const before = throughHestia();
  expect(before).toBeGreaterThan(0);

  // The home has a list of its own and has not heard of this address.
  await link(page, await codeFor(pages, 'Lamps', []));
  const atHome = await page.evaluate(
    async () => (await window.app.hestia.proxy.routes()).find((one) => !one.readsTraffic)?.id ?? '',
  );
  expect(await call(atHome)).toBe('target_not_approved');
  expect(await ask(atHome)).toBe('waiting');
  await expect(pages.getByText('the app asks for an address')).toBeVisible();
  await pages.getByRole('button', { name: `Allow ${target}` }).click();
  await expect(pages.getByRole('button', { name: `Remove ${target}` })).toBeVisible();
  expect(await call(atHome)).toBe('in pieces');
  for (const secret of [question, 'api.synthetic.example', 'its-own', '/api/chat']) {
    expect(holds(stack.relayed, secret), secret).toBe(false);
    expect(home.output, secret).not.toContain(secret);
  }
  for (const secret of [question, 'its-own', '/api/chat']) {
    expect(stack.find(secret), secret).toEqual([]);
  }

  // Everything is a warning, in red, on both pages.
  await pages.getByRole('button', { name: 'Allow any address for Lamps' }).click();
  await button(pages, 'Allow all').click();
  await expect(pages.getByText('Something here is not safe.')).toBeAttached();

  await home.end();
  await expect.poll(() => call(atHome)).toBe('home_offline');
  expect(throughHestia()).toBe(before);
  expect(await call('hestia')).toBe('in pieces');
  expectStatus(problems, 403);
});

test('an app learns that its link was removed, that the home is away, and that it is back', async ({
  page,
  browser,
  stack,
  home,
  problems,
}) => {
  const pages = await connectHome(page, browser, stack, home);
  await addService(pages, 'Ollama', 'Ollama', home.ollama);
  await openApp(page, stack, home);
  await link(page, await codeFor(pages, 'Lamps', ['Ollama']));
  /** Asks the service the app has held since the first time, as an app would. */
  const ask = () =>
    page.evaluate(async () => {
      const held = window as unknown as { service?: { url: string; fetch: typeof fetch } };
      if (!held.service) {
        const [first] = await window.app.hestia.services();
        if (first) held.service = first;
      }
      if (!held.service) return 'no service';
      return held.service.fetch(`${held.service.url}/api/tags`).then(
        ({ status }) => status,
        (error) => `${error.name}: ${error.cause?.code}`,
      );
    });
  expect(await ask()).toBe(200);

  await home.end();
  await expect.poll(ask).toBe('TypeError: home_offline');
  await home.start();
  await expect.poll(ask).toBe(200);

  // It has started again, so it wants to know who is there.
  await pages.reload();
  await pages.getByLabel('Password').fill(password);
  await button(pages, 'Sign in').click();
  await pages.getByRole('button', { name: 'Remove Lamps' }).click();
  await button(pages, 'Remove').click();
  await expect(pages.getByText('No app can reach this computer.')).toBeVisible();
  await expect.poll(ask).toBe('TypeError: not_linked');
  expectStatus(problems, 0);
});
