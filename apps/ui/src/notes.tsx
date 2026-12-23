// SPDX-License-Identifier: AGPL-3.0-only
import { useTranslation } from 'react-i18next';

/** A triangle with an exclamation mark. What it means is always beside it, as text. */
export function WarningSign({ degree }: { degree: 'red' | 'amber' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`size-5 shrink-0 ${degree === 'red' ? 'text-danger' : 'text-warning'}`}
    >
      <path
        d="M12 3.5 22 20.5H2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M12 10v5m0 2.2v.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** Red: a protection was switched off. Amber: a default that could be stricter. */
export interface SecurityNote {
  id: string;
  degree: 'red' | 'amber';
  what: string;
  why: string;
  steps: string[];
}

/** What in a setup is not fully safe: what, why, and how to close it. */
export function SecurityNotes({ notes }: { notes: readonly SecurityNote[] }) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-3">
      {notes.map(({ id, degree, what, why, steps }) => (
        <li
          key={id}
          className={`flex flex-col gap-3 rounded-[10px] border-2 bg-surface px-3 py-3 ${degree === 'red' ? 'border-danger' : 'border-line'}`}
        >
          <h3 className="flex gap-3 font-medium text-text">
            <WarningSign degree={degree} />
            <span className="min-w-0">
              <span className="sr-only">{t(`ui.notes.${degree}`)} </span>
              {what}
            </span>
          </h3>
          <p>{why}</p>
          <div>
            <p className="font-medium text-text">{t('ui.notes.how')}</p>
            <ol className="ml-5 list-decimal">
              {steps.map((step) => (
                <li key={step} className="mt-1 pl-1">
                  {step}
                </li>
              ))}
            </ol>
          </div>
        </li>
      ))}
    </ul>
  );
}
