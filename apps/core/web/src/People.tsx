// SPDX-License-Identifier: AGPL-3.0-only
import {
  type InvitationLink,
  invitationDays,
  type People as PeopleAnswer,
  type PeopleEvent,
  type PersonChange,
} from 'hestia-protocol';
import {
  amountOf,
  asFailure,
  Button,
  Field,
  FormError,
  labelClass,
  Page,
  QrCode,
  useForm,
} from 'hestia-ui';
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { changePerson, invite, makeLink, readPeople, withdrawInvitation } from './api.ts';
import { dayOf } from './day.ts';
import { confirm, loadOpaque } from './opaque.ts';

type Person = PeopleAnswer['people'][number];
type Invitation = PeopleAnswer['invitations'][number];

/** A link that was just made, and for whom. */
type Fresh = InvitationLink & { readonly renews: string | null };

const cardClass = 'flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3';

/** The admins' page: who shares this server, and who may come. */
export function People({ onSignedOut }: { onSignedOut: () => Promise<unknown> }) {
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
      await finish('The link no longer works.');
    });

  return (
    <Page
      title="People"
      aside={
        <a href="/" className="text-accent-text underline underline-offset-4">
          Your account
        </a>
      }
    >
      <p>
        Everyone here has a space of their own. You decide who comes in. What they store is
        encrypted, for you as well.
      </p>
      {failure && <FormError>{failure}</FormError>}
      {failure && !all && (
        <Button look="secondary" disabled={busy} onClick={load}>
          Try again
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
              Invite someone
            </Button>
          )}
          {all.invitations.length > 0 && (
            <Section title="Open links">
              <ul className="flex flex-col gap-3">
                {all.invitations.map((invitation) => (
                  <li key={invitation.id} className={cardClass}>
                    <div className="flex flex-col gap-1">
                      <bdi className="break-words text-text">
                        {invitation.username ?? 'Someone new'}
                      </bdi>
                      <p className="text-sm">
                        {invitation.renews ? 'New sign-in link' : `Invited as ${invitation.role}`},
                        until {dayOf(invitation.expiresAt)}
                      </p>
                    </div>
                    <Button
                      look="secondary"
                      disabled={busy}
                      aria-label={`Withdraw the link for ${invitation.username ?? 'someone new'}`}
                      onClick={() => withdraw(invitation)}
                    >
                      Withdraw
                    </Button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Who is here">
            <ul className="flex flex-col gap-3">
              {all.people.map((person) => (
                <li key={person.id} className={cardClass}>
                  <div className="flex flex-col gap-1">
                    <bdi className="break-words text-text">
                      {person.username}
                      {person.you && ' (you)'}
                    </bdi>
                    <p className="text-sm">{stateOf(person)}</p>
                    <p className="text-sm">
                      Since {dayOf(person.since)}, {amountOf(person.bytes)} stored
                    </p>
                  </div>
                  {open === person.id ? (
                    <ChangeForm person={person} onCancel={() => setOpen(null)} onDone={finish} />
                  ) : (
                    !person.you && (
                      <Button
                        look="secondary"
                        disabled={busy}
                        aria-label={`Change ${person.username}`}
                        onClick={() => setOpen(person.id)}
                      >
                        Change…
                      </Button>
                    )
                  )}
                </li>
              ))}
            </ul>
          </Section>
          <Section title="What was done">
            <ul className="flex flex-col gap-2 text-sm">
              {all.log.map((entry, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: entries have nothing of their own to tell them apart
                <li key={index}>
                  {dayOf(entry.at)}: <bdi>{entry.actor ?? 'Someone'}</bdi> {said[entry.event]}
                  {subjectOf(entry)}
                </li>
              ))}
            </ul>
            {all.log.length === 0 && <p className="text-sm">Nothing yet.</p>}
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

function stateOf({ role, state, deletedFrom }: Person): string {
  const name = role === 'admin' ? 'Admin' : 'Member';
  if (state === 'suspended') return `${name}, suspended`;
  if (state === 'removed') {
    return `Removed. Can still read until ${dayOf(deletedFrom ?? 0)}, then everything is deleted`;
  }
  return name;
}

/** The link and its QR code, this once. */
function FreshLink({ link: { link, renews }, onDone }: { link: Fresh; onDone: () => void }) {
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
        {renews === null
          ? 'Send this link to the person, or let them scan it. '
          : `Send this link to ${renews}, or let them scan it. `}
        It works once, for whoever uses it first, and you won't see it again here.
      </p>
      <QrCode text={link} />
      <code className="font-mono text-sm break-all text-text select-all">{link}</code>
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button look="secondary" onClick={onDone}>
          Done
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
  const { form, busy, errorAt, failure } = useForm(async (value) =>
    send(await confirm(value('password')), value),
  );
  return (
    <form {...form} className="flex flex-col gap-4">
      {children}
      <Field
        label="Your own password"
        name="password"
        type="password"
        autoComplete="current-password"
        hint="So that nobody else does this at your screen."
        error={errorAt('password')}
      />
      {failure && <FormError>{failure.message}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'One moment…' : submit}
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
  return (
    <section className={cardClass}>
      <h2 className="font-bold text-text">Invite someone</h2>
      <Confirmed
        submit="Make a link"
        onCancel={onCancel}
        send={async (proof, value) => {
          const role = value('role') === 'admin' ? 'admin' : 'member';
          const days = invitationDays.find((days) => String(days) === value('days')) ?? 7;
          const username = value('username').trim();
          const link = await invite({ proof, role, days, ...(username && { username }) });
          await onDone('The link is ready.', { ...link, renews: null });
        }}
      >
        <Field
          label="Username, if you like"
          name="username"
          autoComplete="off"
          required={false}
          autoFocus
          hint="A suggestion. The person can choose another."
        />
        <Choices
          label="Role"
          name="role"
          options={[
            { value: 'member', title: 'Member' },
            { value: 'admin', title: 'Admin', hint: 'Can do everything on this page, like you.' },
          ]}
        />
        <Choices
          label="The link works for"
          name="days"
          initial="7"
          options={invitationDays.map((days) => ({
            value: String(days),
            title: days === 1 ? '1 day' : `${days} days`,
          }))}
        />
      </Confirmed>
    </section>
  );
}

type Action = PersonChange['change'] | 'link';

const link = {
  value: 'link',
  title: 'New sign-in link',
  hint: 'For a forgotten password. Once it is used, every other sign-in and app access of this person ends.',
} as const;
const remove = {
  value: 'remove',
  title: 'Remove',
  hint: 'Can still sign in and read for 30 days, to take everything along, but save nothing. Then it is all deleted. If they must be out at once, suspend them.',
} as const;

function actionsFor({ state, role }: Person): { value: Action; title: string; hint: string }[] {
  if (state === 'removed') {
    return [
      {
        value: 'reinstate',
        title: 'Take back',
        hint: 'Can save again. Everything they have stored is still there.',
      },
      link,
    ];
  }
  if (state === 'suspended') {
    return [
      {
        value: 'reinstate',
        title: 'Reinstate',
        hint: 'Can sign in again and finds everything they have stored. Their apps have to be connected again.',
      },
      remove,
    ];
  }
  return [
    link,
    role === 'admin'
      ? { value: 'make_member', title: 'Make a member', hint: 'Can no longer change people.' }
      : { value: 'make_admin', title: 'Make an admin', hint: 'Can do everything here, like you.' },
    {
      value: 'suspend',
      title: 'Suspend',
      hint: 'Is signed out everywhere, and their apps reach nothing here, from this moment. What they have stored is kept until you reinstate or remove them.',
    },
    remove,
  ];
}

const results: Record<PersonChange['change'], string> = {
  suspend: 'is suspended.',
  reinstate: 'is back.',
  remove: 'is removed.',
  make_admin: 'is an admin now.',
  make_member: 'is a member now.',
};

function ChangeForm({ person, onCancel, onDone }: FormProps & { person: Person }) {
  const actions = actionsFor(person);
  return (
    <Confirmed
      submit="Confirm"
      onCancel={onCancel}
      send={async (proof, value) => {
        const action = actions.find(({ value: name }) => name === value('action'))?.value;
        if (action === undefined) return;
        const { id, username } = person;
        if (action === 'link') {
          const made = await makeLink(proof, id);
          return onDone('The link is ready.', { ...made, renews: username });
        }
        await changePerson({ proof, id, change: action });
        await onDone(`${username} ${results[action]}`);
      }}
    >
      <Choices label={`What to do with ${person.username}`} name="action" options={actions} focus />
    </Confirmed>
  );
}

const said: Record<PeopleEvent, string> = {
  'person.invited': 'made an invitation',
  'person.uninvited': 'withdrew a link',
  'person.joined': 'joined',
  'person.suspended': 'suspended',
  'person.reinstated': 'reinstated',
  'person.removed': 'removed',
  'person.made_admin': 'made an admin of',
  'person.made_member': 'made a member of',
  'person.link_made': 'made a sign-in link for',
  'person.link_used': 'set a new password',
};
/** Those that need no one else to be complete. */
const alone: readonly PeopleEvent[] = [
  'person.invited',
  'person.uninvited',
  'person.joined',
  'person.link_used',
];

const subjectOf = ({ event, subject }: PeopleAnswer['log'][number]) =>
  !alone.includes(event) && (
    <>
      {' '}
      <bdi>{subject ?? 'someone who is gone'}</bdi>
    </>
  );
