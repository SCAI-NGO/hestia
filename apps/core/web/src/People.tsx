// SPDX-License-Identifier: AGPL-3.0-only
import {
  type InvitationLink,
  invitationDays,
  type People as PeopleAnswer,
  type PersonChange,
} from 'hestia-protocol';
import {
  amountOf,
  asFailure,
  Button,
  dayOf,
  Field,
  Filled,
  FormError,
  labelClass,
  Page,
  QrCode,
  useForm,
} from 'hestia-ui';
import type { TFunction } from 'i18next';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { changePerson, invite, makeLink, readPeople, withdrawInvitation } from './api.ts';
import { confirm, loadOpaque } from './opaque.ts';

type Person = PeopleAnswer['people'][number];
type Invitation = PeopleAnswer['invitations'][number];

/** A link that was just made, and for whom. */
type Fresh = InvitationLink & { readonly renews: string | null };

const cardClass = 'flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3';

/** The admins' page: who shares this server, and who may come. */
export function People({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [all, setAll] = useState<PeopleAnswer | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Whose form is open: a person's ID, or `invite`. */
  const [open, setOpen] = useState<string | null>(null);
  const [fresh, setFresh] = useState<Fresh | null>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const [done, setDone] = useState('');

  const attempt = useCallback(
    async (work: () => Promise<void>) => {
      setBusy(true);
      setFailure(null);
      try {
        await work();
      } catch (error) {
        const failure = asFailure(error);
        // Someone else may have made this person a member since the page was opened: the start page knows.
        if (failure.code === 'not_signed_in' || failure.code === 'not_admin') await onSignedOut();
        setFailure(failure.message);
      }
      setBusy(false);
    },
    [onSignedOut],
  );
  const load = useCallback(() => attempt(async () => setAll(await readPeople())), [attempt]);
  useEffect(() => {
    void load();
    void loadOpaque().catch(() => {});
  }, [load]);

  /** After a change: says so, and shows how things are now. */
  const finish = async (said: string, link: Fresh | null = null) => {
    setOpen(null);
    setFresh(link);
    setDone(said);
    await load();
    status.current?.focus();
  };
  const withdraw = ({ id }: Invitation) =>
    attempt(async () => {
      await withdrawInvitation(id);
      await finish(t('people.withdrawn'));
    });

  return (
    <Page
      title={t('people.title')}
      aside={
        <a href="/" className="text-accent-text underline underline-offset-4">
          {t('people.account')}
        </a>
      }
    >
      <p>{t('people.intro')}</p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !all && (
        <Button look="secondary" disabled={busy} onClick={load}>
          {t('ui.tryAgain')}
        </Button>
      )}
      <p
        ref={status}
        role="status"
        tabIndex={-1}
        className={done ? 'text-text outline-none' : 'sr-only'}
      >
        {done}
      </p>
      {fresh && <FreshLink link={fresh} onDone={() => setFresh(null)} />}
      {all && (
        <>
          {open === 'invite' ? (
            <InviteForm onCancel={() => setOpen(null)} onDone={finish} />
          ) : (
            <Button disabled={busy} onClick={() => setOpen('invite')}>
              {t('people.invite')}
            </Button>
          )}
          {all.invitations.length > 0 && (
            <Section title={t('people.openLinks')}>
              <ul className="flex flex-col gap-3">
                {all.invitations.map((invitation) => (
                  <li key={invitation.id} className={cardClass}>
                    <div className="flex flex-col gap-1">
                      <bdi className="break-words text-text">
                        {invitation.username ?? t('people.someoneNew')}
                      </bdi>
                      <p className="text-sm">
                        {t(kindOf(invitation), { day: dayOf(invitation.expiresAt) })}
                      </p>
                    </div>
                    <Button
                      look="secondary"
                      disabled={busy}
                      aria-label={t('people.withdrawFor', {
                        name: invitation.username ?? t('people.someoneNew'),
                      })}
                      onClick={() => withdraw(invitation)}
                    >
                      {t('people.withdraw')}
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title={t('people.here')}>
            <ul className="flex flex-col gap-3">
              {all.people.map((person) => (
                <li key={person.id} className={cardClass}>
                  <div className="flex flex-col gap-1">
                    <bdi className="break-words text-text">
                      {person.you ? t('people.you', { name: person.username }) : person.username}
                    </bdi>
                    <p className="text-sm">{stateOf(person, t)}</p>
                    <p className="text-sm">
                      {t('people.since', {
                        day: dayOf(person.since),
                        amount: amountOf(person.bytes),
                      })}
                    </p>
                  </div>
                  {open === person.id ? (
                    <ChangeForm person={person} onCancel={() => setOpen(null)} onDone={finish} />
                  ) : (
                    !person.you && (
                      <Button
                        look="secondary"
                        disabled={busy}
                        aria-label={t('people.changeOne', { name: person.username })}
                        onClick={() => setOpen(person.id)}
                      >
                        {t('people.change')}
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          </Section>
          <Section title={t('people.log')}>
            <ul className="flex flex-col gap-2 text-sm">
              {all.log.map((entry, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: entries have nothing of their own to tell them apart
                <li key={index}>
                  {dayOf(entry.at)}:{' '}
                  <Filled
                    text={t(`people.events.${eventOf(entry)}`)}
                    parts={{
                      actor: <bdi>{entry.actor ?? t('people.someone')}</bdi>,
                      subject: <bdi>{entry.subject ?? t('people.someoneGone')}</bdi>,
                    }}
                  />
                </li>
              ))}
            </ul>
            {all.log.length === 0 && <p className="text-sm">{t('people.noLog')}</p>}
          </Section>
        </>
      )}
    </Page>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-bold text-text">{title}</h2>
      {children}
    </section>
  );
}

const kindOf = ({ renews, role }: Invitation) =>
  renews ? 'people.renews' : role === 'admin' ? 'people.invitedAdmin' : 'people.invitedMember';

function stateOf({ role, state, deletedFrom }: Person, t: TFunction): string {
  const isAdmin = role === 'admin';
  if (state === 'suspended') return t(isAdmin ? 'people.suspendedAdmin' : 'people.suspendedMember');
  if (state === 'removed') return t('people.removed', { day: dayOf(deletedFrom ?? 0) });
  return t(isAdmin ? 'people.admin' : 'people.member');
}

/** The part of its name that says what happened, which is what the texts go by. */
const eventOf = ({ event }: PeopleAnswer['log'][number]) =>
  event.slice('person.'.length) as EventName<typeof event>;
type EventName<E> = E extends `person.${infer Name}` ? Name : never;

/** The link and its QR code, this once. */
function FreshLink({ link: { link, renews }, onDone }: { link: Fresh; onDone: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    // Without the right to write there, the link can still be selected.
    await navigator.clipboard.writeText(link).then(
      () => setCopied(true),
      () => {},
    );
  };
  return (
    <div className="flex flex-col gap-3 rounded-[10px] border-2 border-accent bg-surface px-3 py-3">
      <p>
        {renews === null ? t('people.linkForNew') : t('people.linkFor', { name: renews })}{' '}
        {t('people.linkOnce')}
      </p>
      <QrCode text={link} />
      <code className="font-mono text-sm break-all text-text select-all">{link}</code>
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" onClick={copy}>
          {t(copied ? 'ui.copied' : 'ui.copy')}
        </Button>
        <Button look="secondary" onClick={onDone}>
          {t('ui.done')}
        </Button>
      </div>
    </div>
  );
}

interface FormProps {
  onCancel: () => void;
  onDone: (said: string, link?: Fresh) => Promise<void>;
}

/** Some choices, the password, and the two ways out. */
function Confirmed({
  send,
  onCancel,
  submit,
  children,
}: {
  send: (proof: string, value: (name: string) => string) => Promise<void>;
  onCancel: () => void;
  submit: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { form, busy, errorAt, failure } = useForm(async (value) =>
    send(await confirm(value('password')), value),
  );
  return (
    <form {...form} className="flex flex-col gap-4">
      {children}
      <Field
        label={t('password.own')}
        name="password"
        type="password"
        autoComplete="current-password"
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

/** One of several. The first is chosen unless `initial` says otherwise. */
function Choices({
  label,
  name,
  options,
  initial = options[0]?.value,
  focus = false,
}: {
  label: string;
  name: string;
  options: readonly { value: string; title: string; hint?: string }[];
  initial?: string | undefined;
  /** Whether it takes the focus when it appears. */
  focus?: boolean;
}) {
  const id = useId();
  const box = useRef<HTMLFieldSetElement>(null);
  // The button that was pressed is gone, and the focus with it.
  useEffect(() => {
    if (focus) box.current?.querySelector<HTMLInputElement>('input:checked')?.focus();
  }, [focus]);
  return (
    <fieldset ref={box} className="flex flex-col gap-1">
      <legend className={`${labelClass} mb-1.5 text-muted`}>{label}</legend>
      {options.map(({ value, title, hint }) => (
        <label key={value} className="flex min-h-11 items-start gap-3 py-2">
          <input
            type="radio"
            name={name}
            value={value}
            aria-labelledby={`${id}-${value}`}
            aria-describedby={hint && `${id}-${value}-hint`}
            defaultChecked={value === initial}
            className="mt-1 size-4 shrink-0 accent-accent"
          />
          <span className="flex flex-col">
            <span id={`${id}-${value}`} className="text-text">
              {title}
            </span>
            {hint && (
              <span id={`${id}-${value}-hint`} className="text-sm">
                {hint}
              </span>
            )}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function InviteForm({ onCancel, onDone }: FormProps) {
  const { t } = useTranslation();
  return (
    <section className={cardClass}>
      <h2 className="font-bold text-text">{t('people.invite')}</h2>
      <Confirmed
        submit={t('people.makeLink')}
        onCancel={onCancel}
        send={async (proof, value) => {
          const role = value('role') === 'admin' ? 'admin' : 'member';
          const days = invitationDays.find((days) => String(days) === value('days')) ?? 7;
          const username = value('username').trim();
          const link = await invite({ proof, role, days, ...(username && { username }) });
          await onDone(t('people.linkReady'), { ...link, renews: null });
        }}
      >
        <Field
          label={t('people.suggested')}
          name="username"
          autoComplete="off"
          required={false}
          autoFocus
          hint={t('people.suggestedHint')}
        />
        <Choices
          label={t('people.role')}
          name="role"
          options={[
            { value: 'member', title: t('people.member') },
            { value: 'admin', title: t('people.admin'), hint: t('people.adminHint') },
          ]}
        />
        <Choices
          label={t('people.works')}
          name="days"
          initial="7"
          options={invitationDays.map((days) => ({
            value: String(days),
            title: t('people.days', { count: days }),
          }))}
        />
      </Confirmed>
    </section>
  );
}

type Action = PersonChange['change'] | 'link';

function actionsFor(
  { state, role }: Person,
  t: TFunction,
): { value: Action; title: string; hint: string }[] {
  const option = (value: Action, name: keyof typeof hintOf) => ({
    value,
    title: t(`people.actions.${name}`),
    hint: t(`people.actions.${hintOf[name]}`),
  });
  const link = option('link', 'link');
  const remove = option('remove', 'remove');
  if (state === 'removed') return [option('reinstate', 'takeBack'), link];
  if (state === 'suspended') return [option('reinstate', 'reinstate'), remove];
  return [
    link,
    role === 'admin' ? option('make_member', 'makeMember') : option('make_admin', 'makeAdmin'),
    option('suspend', 'suspend'),
    remove,
  ];
}

const hintOf = {
  link: 'linkHint',
  remove: 'removeHint',
  takeBack: 'reinstateHint',
  reinstate: 'reinstateHint',
  makeMember: 'makeMemberHint',
  makeAdmin: 'makeAdminHint',
  suspend: 'suspendHint',
} as const;

function ChangeForm({ person, onCancel, onDone }: FormProps & { person: Person }) {
  const { t } = useTranslation();
  const actions = actionsFor(person, t);
  return (
    <Confirmed
      submit={t('people.confirm')}
      onCancel={onCancel}
      send={async (proof, value) => {
        const action = actions.find(({ value: name }) => name === value('action'))?.value;
        if (action === undefined) return;
        const { id, username } = person;
        if (action === 'link') {
          const made = await makeLink(proof, id);
          return onDone(t('people.linkReady'), { ...made, renews: username });
        }
        await changePerson({ proof, id, change: action });
        await onDone(t(`people.results.${action}`, { name: username }));
      }}
    >
      <Choices
        label={t('people.what', { name: person.username })}
        name="action"
        options={actions}
        focus
      />
    </Confirmed>
  );
}
