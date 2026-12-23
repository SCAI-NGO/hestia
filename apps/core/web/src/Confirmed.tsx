// SPDX-License-Identifier: AGPL-3.0-only

// What the pages use for whatever needs the password once more.
import { amountOf, Button, Field, FormError, useForm } from 'hestia-ui';
import type { TFunction } from 'i18next';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { confirm } from './opaque.ts';

export const cardClass =
  'flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3';

/** `3 GB`, or `3 GB of 10 GB`. */
export const stored = (bytes: number, limit: number | null, t: TFunction): string =>
  limit === null
    ? amountOf(bytes)
    : t('stored.of', { amount: amountOf(bytes), limit: amountOf(limit) });

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-bold text-text">{title}</h2>
      {children}
    </section>
  );
}

/** Some choices, the password, and the two ways out. `send` asks for the proof once what was chosen makes sense. */
export function Confirmed({
  send,
  onCancel,
  submit,
  children,
  fields,
  autoFocus = false,
}: {
  send: (askProof: () => Promise<string>, value: (name: string) => string) => Promise<void>;
  onCancel: () => void;
  submit: string;
  children?: ReactNode | ((errorAt: (name: string) => string | undefined) => ReactNode);
  /** Where the errors go that are about a field of `children`. */
  fields?: Record<string, string>;
  /** Whether the password takes the focus, if there is nothing before it to fill in. */
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useForm(
    (value) => send(() => confirm(value('password')), value),
    null,
    fields,
  );
  return (
    <form {...form} className="flex flex-col gap-4">
      {typeof children === 'function' ? children(errorAt) : children}
      <Field
        label={t('password.own')}
        name="password"
        type="password"
        autoComplete="current-password"
        autoFocus={autoFocus}
        hint={t('password.ownHint')}
        error={errorAt('password')}
      />
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={onCancel}>
          {t('ui.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? t('ui.oneMoment') : submit}
        </Button>
      </div>
    </form>
  );
}
