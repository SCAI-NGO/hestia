// SPDX-License-Identifier: AGPL-3.0-only

import { Button, Field, FormError, useForm } from 'hestia-ui';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Section } from './Confirmed.tsx';
import { NewPasswordFields, readNewPassword } from './NewPassword.tsx';
import { changePassword, confirm, loadOpaque } from './opaque.ts';

/** A new password for whoever knows the old one. */
export function Password({ username }: { username: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  return (
    <Section title={t('password.label')}>
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={done ? 'text-text outline-none' : 'sr-only'}
      >
        {done && t('password.changed')}
      </p>
      {open ? (
        <ChangeForm
          username={username}
          onCancel={() => setOpen(false)}
          onDone={() => {
            setOpen(false);
            setDone(true);
            status.current?.focus();
          }}
        />
      ) : (
        <Button
          look="secondary"
          onClick={() => {
            setOpen(true);
            setDone(false);
            void loadOpaque().catch(() => {});
          }}
        >
          {t('password.change')}
        </Button>
      )}
    </Section>
  );
}

const fields = {
  password_wrong: 'oldPassword',
  password_short: 'password',
  password_mismatch: 'passwordAgain',
};

function ChangeForm({
  username,
  onCancel,
  onDone,
}: {
  username: string;
  onCancel: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useForm(
    async (value) => {
      const password = readNewPassword(value);
      await changePassword(await confirm(value('oldPassword')), password);
      onDone();
    },
    null,
    fields,
  );
  return (
    <form {...form} className="flex flex-col gap-4">
      <p>{t('password.changeMeans')}</p>
      {/* So that a password manager knows whose password this is. */}
      <input type="hidden" name="username" autoComplete="username" value={username} />
      <Field
        label={t('password.old')}
        name="oldPassword"
        type="password"
        autoComplete="current-password"
        autoFocus
        error={errorAt('oldPassword')}
      />
      <NewPasswordFields errorAt={errorAt} />
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={onCancel}>
          {t('ui.cancel')}
        </Button>
        <Button type="submit" disabled={busy}>
          {t(busy ? 'ui.oneMoment' : 'ui.save')}
        </Button>
      </div>
    </form>
  );
}
