// SPDX-License-Identifier: AGPL-3.0-only
import { type Loaders, setUpLanguages } from 'hestia-ui';
import en from './locales/en.ts';

// So that the compiler knows the keys and what they are filled with.
declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en };
    returnNull: false;
  }
}

/** Fetched only when somebody reads them. */
export const translations: Loaders = {
  de: () => import('./locales/de.ts'),
  fr: () => import('./locales/fr.ts'),
  es: () => import('./locales/es.ts'),
  it: () => import('./locales/it.ts'),
  uk: () => import('./locales/uk.ts'),
  bg: () => import('./locales/bg.ts'),
  ja: () => import('./locales/ja.ts'),
  'pt-BR': () => import('./locales/pt-BR.ts'),
  ko: () => import('./locales/ko.ts'),
  'zh-TW': () => import('./locales/zh-TW.ts'),
  sw: () => import('./locales/sw.ts'),
};

setUpLanguages(en, translations);
