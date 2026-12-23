// SPDX-License-Identifier: AGPL-3.0-only

// After Kumbukumbu's web/src/theme/apply.ts.
import { useMemo, useSyncExternalStore } from 'react';
import { schemes } from './schemes.ts';

const storageKey = 'hestia.theme';

export type Mode = 'system' | 'dark' | 'light';

/** `night` is a dark scheme and `day` a light one; following the system they take turns. */
export interface Theme {
  readonly mode: Mode;
  readonly night: string;
  readonly day: string;
}

const following: Theme = { mode: 'system', night: 'kumbu', day: 'catppuccin-latte' };
const modes: readonly Mode[] = ['system', 'dark', 'light'];

/** The choice made in this browser. The storage may be closed to us or hold anything, so each part is checked. */
export function storedTheme(): Theme {
  let kept: Partial<Record<keyof Theme, unknown>> | null = null;
  try {
    kept = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
  } catch {
    // As if nothing had been chosen.
  }
  const scheme = (id: unknown, light: boolean, otherwise: string) =>
    schemes.find((scheme) => scheme.id === id && scheme.light === light)?.id ?? otherwise;
  return {
    mode: modes.find((mode) => mode === kept?.mode) ?? following.mode,
    night: scheme(kept?.night, false, following.night),
    day: scheme(kept?.day, true, following.day),
  };
}

const systemIsDark = () => window.matchMedia?.('(prefers-color-scheme: dark)');

function show({ mode, night, day }: Theme): void {
  const dark = mode === 'dark' || (mode === 'system' && systemIsDark()?.matches !== false);
  document.documentElement.dataset.scheme = dark ? night : day;
}

const listeners = new Set<() => void>();

/** Keeps the choice, in this browser only, and shows it. */
export function applyTheme(theme: Theme): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(theme));
  } catch {
    // It still applies for this visit.
  }
  for (const listener of listeners) listener();
  show(theme);
}

export function useStoredTheme(): Theme {
  // As text: a new object at every look would never settle.
  const kept = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => JSON.stringify(storedTheme()),
  );
  return useMemo(() => JSON.parse(kept) as Theme, [kept]);
}

/** At the start, before anything is drawn. */
export function startTheme(): void {
  show(storedTheme());
  systemIsDark()?.addEventListener('change', () => show(storedTheme()));
}
