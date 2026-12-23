// SPDX-License-Identifier: AGPL-3.0-only
import { languages } from 'hestia-ui';
import { gapsIn, wordsIn } from 'hestia-ui/checks';
import { parseAst } from 'vite';
import { expect, test } from 'vitest';
import { translations } from './i18n.ts';
import en from './locales/en.ts';

test.each(Object.entries(translations))('%s says everything', async (code, load) => {
  const { locale } = languages.find((language) => language.code === code) ?? {};
  expect(gapsIn(en, (await load()).default, locale ?? '')).toEqual([]);
});

test('no words are written past the translations', () => {
  const pages = import.meta.glob<string>(['./*.tsx', '!./*.test.tsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  expect(Object.keys(pages).length).toBeGreaterThan(5);
  expect(Object.values(pages).flatMap((code) => wordsIn(code, parseAst))).toEqual([]);
});
