// SPDX-License-Identifier: AGPL-3.0-only
import type { ApprovalDetails, Scope } from 'hestia-protocol';
import { Address, asFailure, Button, Failure, FormError, labelClass, Page } from 'hestia-ui';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { readRequest, sendDecision } from './api.ts';
import { useSettled } from './useSettled.ts';

/** What a right means. One that is missing here cannot be given: nobody should allow what they were not told. */
const scopeTexts: Partial<Record<Scope, string>> = {
  records:
    "Store and read its data here. This server can't read the content if the app encrypts it.",
  blobs:
    "Store and read files here. The same goes for them: this server can't read what is encrypted.",
  link: "See the names of your home links and connect to them. What it may use there, you decide on that computer. This server can't read what passes.",
};

type View =
  | { readonly details: ApprovalDetails; readonly notice?: string; readonly failure?: string }
  | { readonly problem: Failure };

/** Failures that may pass by themselves; every other one is about the request, which stays as bad as it is. */
const passing = ['unreachable', 'internal'];

/** Asks whether the app that sent the person here may have access. `onDone` is called if they are signed out by now. */
export function Approve({ onDone }: { onDone: () => Promise<unknown> }) {
  const [query] = useState(location.search);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [changes, setChanges] = useState(0);
  // Only once there is something to read, and again when it has changed.
  const settled = useSettled(view === null ? null : changes);

  const giveUp = useCallback(
    async (problem: Failure) => {
      if (problem.code === 'not_signed_in') await onDone();
      setView({ problem });
    },
    [onDone],
  );

  const load = useCallback(
    async (notice?: string) => {
      try {
        const details = await readRequest(query);
        if (details.scopes.some((scope) => !scopeTexts[scope])) {
          throw new Failure(
            'scope_not_allowed',
            'The app asks for a right this version does not offer.',
          );
        }
        setView(notice ? { details, notice } : { details });
      } catch (error) {
        await giveUp(asFailure(error));
      }
    },
    [query, giveUp],
  );
  useEffect(() => void load(), [load]);

  // After Back a browser may show the page as it was left, with its buttons off and perhaps out of date.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) location.reload();
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  if (!view) return null;
  if ('problem' in view) {
    return (
      // Its own key: a new page, which takes the focus from the button that is gone.
      <Page key="problem" title="This request can't be answered">
        <FormError>{view.problem.message}</FormError>
        {passing.includes(view.problem.code) && <Button onClick={() => load()}>Try again</Button>}
      </Page>
    );
  }

  const { details, notice, failure } = view;
  const decide = async (approve: boolean, pressed: HTMLButtonElement) => {
    setBusy(true);
    setView({ details });
    try {
      location.assign(await sendDecision(query, approve, details.otherOrigins));
      // Still busy: the browser takes a moment to leave, and there must be no second answer.
      return;
    } catch (error) {
      const failure = asFailure(error);
      if (failure.code === 'request_changed') {
        setChanges((count) => count + 1);
        await load(
          'Something has changed since this page was opened. Read it again before you decide.',
        );
      } else if (passing.includes(failure.code)) {
        // Being disabled has cost the button its focus. It gets it back to try again, once it can take it.
        flushSync(() => {
          setView({ details, failure: failure.message });
          setBusy(false);
        });
        pressed.focus();
      } else {
        await giveUp(failure);
      }
    }
    setBusy(false);
  };

  return (
    // A change makes it a new page: the focus goes back to the top, away from the button just pressed.
    <Page key={changes} title="Let this app in?">
      {notice && <FormError>{notice}</FormError>}
      <dl className="flex flex-col gap-4">
        <Fact label="Address of the app">
          <Address large>{details.origin}</Address>
        </Fact>
        <Fact label="Stores its data under">
          <Address>{details.domain}</Address>
        </Fact>
        <Fact label="What it may do">
          {details.scopes.map((scope) => (
            <p key={scope}>{scopeTexts[scope]}</p>
          ))}
        </Fact>
      </dl>
      {/* The name stands out, so that one with quotation marks in it cannot pass for our own words. */}
      <p className="break-words">
        The app calls itself "<bdi className="font-medium text-text">{details.appName}</bdi>".
        Nobody has checked this name.
      </p>
      {details.otherOrigins.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[10px] border-2 border-warning bg-surface px-3 py-3">
          <h2 className="font-bold text-warning">
            {details.otherOrigins.length > 1
              ? 'Other addresses use this domain'
              : 'Another address uses this domain'}
          </h2>
          {details.otherOrigins.map((other) => (
            <p key={other} className="text-text">
              <Address>{details.origin}</Address> will be able to read and change everything{' '}
              <Address>{other}</Address> has stored.
            </p>
          ))}
        </section>
      )}
      {failure && <FormError>{failure}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button
          look="secondary"
          disabled={busy}
          onClick={(event) => decide(false, event.currentTarget)}
        >
          Decline
        </Button>
        {/* Not "disabled", which would take the focus from whoever comes back to the page with the keyboard. */}
        <Button
          disabled={busy}
          aria-disabled={!settled}
          onClick={(event) => settled && decide(true, event.currentTarget)}
        >
          Allow
        </Button>
      </div>
    </Page>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className={`${labelClass} text-muted`}>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
