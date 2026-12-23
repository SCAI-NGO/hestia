// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  amountOf,
  applyLanguage,
  applyTheme,
  asFailure,
  browserLanguage,
  Failure,
  Filled,
  languages,
  Page,
  startTheme,
  storedLanguage,
  storedTheme,
} from 'hestia-ui';
import { gapsIn, wordsIn } from 'hestia-ui/checks';
import { parseAst } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';
import { translations } from './i18n.ts';
import en from './locales/en.ts';

afterEach(async () => {
  cleanup();
  await applyLanguage('en');
  localStorage.clear();
});

test.each(Object.entries(translations))('%s says everything', async (code, load) => {
  const { locale } = languages.find((language) => language.code === code) ?? {};
  expect(gapsIn(en, (await load()).default, locale ?? '')).toEqual([]);
});

test('no words are written past the translations', () => {
  const pages = import.meta.glob<string>(['./*.tsx', '!./*.test.tsx', '../../../ui/src/*.tsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  expect(Object.keys(pages).length).toBeGreaterThan(10);
  const found = Object.entries(pages).flatMap(([name, code]) =>
    wordsIn(code, parseAst).map((words) => `${name}: ${words}`),
  );
  expect(found).toEqual([]);
  expect(wordsIn('<p title="Hello">you <b>two</b></p>', parseAst)).toEqual(['Hello', 'you', 'two']);
});

test('the browser says which language to begin with, whatever the region', () => {
  expect(browserLanguage(['nl-NL', 'de-AT', 'en-GB'])).toBe('de');
  expect(browserLanguage(['pt-PT'])).toBe('pt-BR');
  expect(browserLanguage(['zh-Hant-HK'])).toBe('zh-TW');
  expect(browserLanguage(['nl', 'sv-SE'])).toBe('en');
  expect(browserLanguage([])).toBe('en');
});

test('a language is chosen at the foot of the page and kept', async () => {
  const user = userEvent.setup();
  render(<Page title="x">x</Page>);
  expect(screen.queryByRole('radio')).toBeNull();
  await user.click(screen.getByText('Language and colours'));
  await user.click(await screen.findByRole('radio', { name: 'Deutsch' }));
  await screen.findByText('Sprache und Farben');
  expect(document.documentElement.lang).toBe('de');
  expect(storedLanguage()).toBe('de');
  expect(amountOf(2_500_000)).toBe('2,5 MB');
  await user.click(screen.getByRole('radio', { name: /^Wie im Browser/ }));
  expect(storedLanguage()).toBe('system');
});

test('what a server says in English is said in the language of the page', async () => {
  await applyLanguage('de');
  const { code, message } = asFailure(
    new Failure('login_failed', 'Username or password is wrong.'),
  );
  expect(code).toBe('login_failed');
  expect(message).toBe('Benutzername oder Passwort ist falsch.');
  // One it does not know yet stays as it is.
  expect(asFailure(new Failure('synthetic', 'As it came.')).message).toBe('As it came.');
});

test('a part cannot bring in parts of its own', () => {
  render(<Filled text="<a/> and <b/>" parts={{ a: '<b/>', b: <i>b</i> }} />);
  expect(document.body.textContent).toBe('<b/> and b');
});

test('the colours are kept and shown, and nonsense in the storage is none', async () => {
  vi.stubGlobal('matchMedia', undefined);
  startTheme();
  vi.unstubAllGlobals();
  // Without a system to ask, dark.
  expect(document.documentElement.dataset.scheme).toBe('kumbu');
  const user = userEvent.setup();
  render(<Page title="x">x</Page>);
  await user.click(screen.getByText('Language and colours'));
  await user.click(await screen.findByRole('radio', { name: 'Light' }));
  expect(document.documentElement.dataset.scheme).toBe('catppuccin-latte');
  expect(screen.queryByRole('radio', { name: 'Nord' })).toBeNull();
  await user.click(screen.getByRole('radio', { name: 'Solarized Light' }));
  expect(document.documentElement.dataset.scheme).toBe('solarized-light');
  expect(storedTheme()).toEqual({ mode: 'light', night: 'kumbu', day: 'solarized-light' });
  localStorage.setItem('hestia.theme', '{"mode":"neon","night":"solarized-light","day":7}');
  expect(storedTheme()).toEqual({ mode: 'system', night: 'kumbu', day: 'catppuccin-latte' });
  applyTheme(storedTheme());
});
