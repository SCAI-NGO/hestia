// SPDX-License-Identifier: AGPL-3.0-only
import { type ReactNode, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { flags } from './flags.ts';
import { applyLanguage, browserLanguage, languages, useStoredLanguage } from './languages.ts';
import { schemes } from './schemes.ts';
import { applyTheme, type Mode, useStoredTheme } from './theme.ts';

/** At the foot of every page, so that it can be found before signing in, whatever language the page is in. */
export function Preferences() {
  const { t } = useTranslation();
  // Its pictures are fetched only once somebody looks.
  const [open, setOpen] = useState(false);
  return (
    <details
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="border-t border-line pt-1 text-sm"
    >
      <summary className="min-h-11 cursor-pointer py-2.5 text-muted focus-visible:outline-2 focus-visible:outline-accent">
        <Globe /> {t('ui.preferences.title')}
      </summary>
      {open && (
        <div className="flex flex-col gap-5 pt-2">
          <p>{t('ui.preferences.where')}</p>
          <LanguageChoices />
          <ThemeChoices />
        </div>
      )}
    </details>
  );
}

/** For whoever cannot read the words beside it. */
const Globe = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className="inline size-4 align-[-0.15em]">
    <path
      d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 0c3 3 3.6 6 3.6 9s-.6 6-3.6 9c-3-3-3.6-6-3.6-9S9 6 12 3ZM3 12h18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    />
  </svg>
);

function LanguageChoices() {
  const { t } = useTranslation();
  const chosen = useStoredLanguage();
  const following = languages.find(({ code }) => code === browserLanguage())?.name ?? '';
  return (
    <Group label={t('ui.preferences.language')}>
      <Option
        name="language"
        wide
        checked={chosen === 'system'}
        onChoose={() => applyLanguage('system')}
      >
        {t('ui.preferences.browser', { language: following })}
      </Option>
      {languages.map(({ code, name }) => (
        <Option
          key={code}
          name="language"
          checked={chosen === code}
          onChoose={() => applyLanguage(code)}
        >
          <img
            src={flags[code]}
            alt=""
            width={20}
            height={15}
            className="h-[15px] w-5 shrink-0 rounded-[2px] object-cover ring-1 ring-line"
          />
          <span lang={code} className="min-w-0 leading-tight">
            {name}
          </span>
        </Option>
      ))}
    </Group>
  );
}

const modes: readonly Mode[] = ['system', 'dark', 'light'];

function ThemeChoices() {
  const { t } = useTranslation();
  const theme = useStoredTheme();
  const cards = (part: 'night' | 'day') =>
    schemes
      .filter(({ light }) => light === (part === 'day'))
      .map(({ id, name }) => (
        <Option
          key={id}
          name={part}
          checked={theme[part] === id}
          onChoose={() => applyTheme({ ...theme, [part]: id })}
        >
          {/* In the scheme's own colours, so that the choice is visible before it is made. */}
          <span
            data-scheme={id}
            aria-hidden="true"
            className="flex h-8 w-12 shrink-0 flex-col justify-center gap-1 rounded-[6px] border border-line bg-bg px-1.5"
          >
            <span className="h-1 w-3/4 rounded-full bg-text" />
            <span className="h-1 w-1/2 rounded-full bg-accent" />
          </span>
          <span className="min-w-0 leading-tight">{name}</span>
        </Option>
      ));
  return (
    <>
      <Group label={t('ui.preferences.colours')} columns={3}>
        {modes.map((mode) => (
          <Option
            key={mode}
            name="mode"
            checked={theme.mode === mode}
            onChoose={() => applyTheme({ ...theme, mode })}
          >
            {t(`ui.preferences.${mode}`)}
          </Option>
        ))}
      </Group>
      {theme.mode !== 'light' && (
        <Group label={t('ui.preferences.darkThemes')}>{cards('night')}</Group>
      )}
      {theme.mode !== 'dark' && (
        <Group label={t('ui.preferences.lightThemes')}>{cards('day')}</Group>
      )}
    </>
  );
}

function Group({
  label,
  columns = 2,
  children,
}: {
  label: string;
  columns?: 2 | 3;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className="flex flex-col gap-1.5">
      <span id={id} className="text-text">
        {label}
      </span>
      <div className={`grid gap-2 ${columns === 3 ? 'grid-cols-3' : 'grid-cols-2'}`}>
        {children}
      </div>
    </div>
  );
}

function Option({
  name,
  checked,
  wide = false,
  onChoose,
  children,
}: {
  name: string;
  checked: boolean;
  wide?: boolean;
  onChoose: () => unknown;
  children: ReactNode;
}) {
  return (
    <label
      className={`relative flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-[10px] border border-line px-2 py-1.5 has-checked:bg-surface-2 has-checked:text-text has-checked:ring-2 has-checked:ring-text has-focus-visible:outline-2 has-focus-visible:outline-accent ${wide ? 'col-span-full' : ''}`}
    >
      <input
        type="radio"
        name={`hestia-${name}`}
        checked={checked}
        onChange={() => onChoose()}
        className="sr-only"
      />
      {children}
    </label>
  );
}
