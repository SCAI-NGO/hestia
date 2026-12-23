// SPDX-License-Identifier: AGPL-3.0-only

// After Kumbukumbu's web/src/i18n/i18n.ts, so that both speak the same languages in the same way.
import i18next from 'i18next';
import { useSyncExternalStore } from 'react';
import { initReactI18next } from 'react-i18next';

/** The languages of the pages, each named in itself. `locale` is what dates and numbers follow. */
export const languages = [
  { code: 'en', name: 'English', locale: 'en-GB' },
  { code: 'de', name: 'Deutsch', locale: 'de-DE' },
  { code: 'fr', name: 'Français', locale: 'fr-FR' },
  { code: 'es', name: 'Español', locale: 'es-ES' },
  { code: 'it', name: 'Italiano', locale: 'it-IT' },
  { code: 'uk', name: 'Українська', locale: 'uk-UA' },
  { code: 'bg', name: 'Български', locale: 'bg-BG' },
  { code: 'ja', name: '日本語', locale: 'ja-JP' },
  { code: 'pt-BR', name: 'Português (Brasil)', locale: 'pt-BR' },
  { code: 'ko', name: '한국어', locale: 'ko-KR' },
  { code: 'zh-TW', name: '中文（台灣）', locale: 'zh-TW' },
  { code: 'sw', name: 'Kiswahili', locale: 'sw-KE' },
] as const;

export type Language = (typeof languages)[number]['code'];
/** `system` follows the browser's languages. */
export type LanguageChoice = 'system' | Language;

/** Another language's texts, fetched when somebody needs them. */
export type Loaders = Record<Exclude<Language, 'en'>, () => Promise<{ default: object }>>;

/**
 * A translation: every key of English. A language may add plural forms that English lacks; the pages' tests check that
 * it has those it needs.
 */
export type Messages<T> = { [K in keyof T]: T[K] extends string ? string : Messages<T[K]> } & {
  [plural: `${string}_${'zero' | 'two' | 'few' | 'many'}`]: string;
};

const storageKey = 'hestia.language';
const isLanguage = (code: unknown): code is Language =>
  languages.some((language) => language.code === code);

let load: Loaders;

/** Once per program, before anything is drawn. English comes with the program, so there are always words. */
export function setUpLanguages(english: object, loaders: Loaders): void {
  load = loaders;
  void i18next.use(initReactI18next).init({
    lng: 'en',
    fallbackLng: 'en',
    resources: { en: { translation: english } },
    initAsync: false,
    // React escapes what it draws.
    interpolation: { escapeValue: false },
    returnNull: false,
  });
}

/** The choice made in this browser. The storage may be closed to us, or hold anything. */
export function storedLanguage(): LanguageChoice {
  try {
    const kept = localStorage.getItem(storageKey);
    return isLanguage(kept) ? kept : 'system';
  } catch {
    return 'system';
  }
}

const mainTag = (code: string) => code.toLowerCase().split(/[-_]/)[0];

/** The first of the browser's languages that the pages speak, whatever the region: closer than English in any case. */
export function browserLanguage(wanted: readonly string[] = navigator.languages ?? []): Language {
  for (const tag of wanted) {
    const spoken = languages.find(({ code }) => mainTag(code) === mainTag(tag));
    if (spoken) return spoken.code;
  }
  return 'en';
}

async function show(choice: LanguageChoice): Promise<void> {
  const language = choice === 'system' ? browserLanguage() : choice;
  if (language !== 'en' && !i18next.hasResourceBundle(language, 'translation')) {
    i18next.addResourceBundle(language, 'translation', (await load[language]()).default);
  }
  await i18next.changeLanguage(language);
  document.documentElement.lang = language;
}

const listeners = new Set<() => void>();

/** Keeps the choice, in this browser only, and shows the pages in it. */
export async function applyLanguage(choice: LanguageChoice): Promise<void> {
  try {
    if (choice === 'system') localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choice);
  } catch {
    // It still applies for this visit.
  }
  for (const listener of listeners) listener();
  // Without a connection the texts stay as they are, and the next visit has another try.
  await show(choice).catch(() => {});
}

/** At the start, before anything is drawn. A language that cannot be fetched leaves English. */
export async function startLanguage(): Promise<void> {
  await show(storedLanguage()).catch(() => show('en'));
}

export function useStoredLanguage(): LanguageChoice {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, storedLanguage);
}

/** What the browser's own formats for dates, numbers and lists go by. */
export const formatLocale = (): string =>
  languages.find(({ code }) => code === i18next.resolvedLanguage)?.locale ?? 'en-GB';

/** Several names in one sentence: "a, b and c". */
export const listOf = (names: readonly string[]): string =>
  new Intl.ListFormat(formatLocale()).format(names);

/** The day of a time in seconds since 1970, where the person is. */
export const dayOf = (seconds: number): string =>
  new Date(seconds * 1000).toLocaleDateString(formatLocale(), { dateStyle: 'medium' });

/** The same with the hour. */
export const timeOf = (seconds: number): string =>
  new Date(seconds * 1000).toLocaleString(formatLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
