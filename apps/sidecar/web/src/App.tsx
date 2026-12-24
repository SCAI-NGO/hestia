// SPDX-License-Identifier: AGPL-3.0-only
import type { Overview, State } from 'hestia-sidecar/src/wire.ts';
import { asFailure, BrandName, Button, FormError, Page, WarningSign } from 'hestia-ui';
import { type MouseEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Apps } from './Apps.tsx';
import { Connection } from './Connection.tsx';
import { SetUp, SignIn } from './Enter.tsx';
import { Reload } from './parts.tsx';
import { leave, request } from './request.ts';
import { Security } from './Security.tsx';
import { Services } from './Services.tsx';

const everyFewSeconds = 5000;

/** Asks the program where things stand, and shows the page that fits. */
export function App() {
  const { t } = useTranslation();
  const [state, setState] = useState<State | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [path, setPath] = useState(location.pathname);

  const load = useCallback(async () => {
    try {
      const state = (await (await request('/api/state')).json()) as State;
      const overview = state.signedIn
        ? ((await (await request('/api/overview')).json()) as Overview)
        : null;
      setState(state);
      setOverview(overview);
      setFailure(null);
    } catch (error) {
      setFailure(asFailure(error).message);
    }
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => !document.hidden && load(), everyFewSeconds);
    const back = () => setPath(location.pathname);
    addEventListener('popstate', back);
    return () => {
      clearInterval(timer);
      removeEventListener('popstate', back);
    };
  }, [load]);

  const page = () => {
    if (failure && !state) {
      return (
        <Page title={t('ui.cannotOpen')}>
          <FormError>{failure}</FormError>
          <Button onClick={load}>{t('ui.tryAgain')}</Button>
        </Page>
      );
    }
    if (!state) return null;
    if (state.needsSetup) return <SetUp />;
    if (!overview) return <SignIn locked={state.locked} />;
    const go = (to: string) => (event: MouseEvent) => {
      event.preventDefault();
      history.pushState(null, '', to);
      setPath(to);
      scrollTo(0, 0);
    };
    const isRed = overview.notes.some(({ degree }) => degree === 'red');
    const sign = isRed && (
      <>
        <WarningSign degree="red" />
        <span className="sr-only">{t('notSafe')} </span>
      </>
    );
    // The program may be gone for a moment. What was there stays, but not as if it were still so.
    const gone = failure && <FormError>{failure}</FormError>;
    if (path === '/security') {
      return (
        <Page
          key="security"
          title={t('security.title')}
          aside={
            <PageLink to="/" onClick={go('/')}>
              {sign}
              {t('overview')}
            </PageLink>
          }
        >
          {gone}
          <Security overview={overview} />
        </Page>
      );
    }
    return (
      <Page
        key="overview"
        title={overview.home?.name ?? t('untitled')}
        aside={
          <PageLink to="/security" onClick={go('/security')}>
            {sign}
            {t('security.title')}
          </PageLink>
        }
      >
        {gone}
        <Connection overview={overview} />
        <Services overview={overview} />
        <Apps overview={overview} />
        <Button look="secondary" onClick={() => leave().finally(load)}>
          {t('enter.signOut')}
        </Button>
      </Page>
    );
  };
  return (
    <BrandName value={t('brand')}>
      <Reload value={load}>{page()}</Reload>
    </BrandName>
  );
}

function PageLink({
  to,
  onClick,
  children,
}: {
  to: string;
  onClick: (event: MouseEvent) => void;
  children: ReactNode;
}) {
  return (
    <a
      href={to}
      onClick={onClick}
      className="flex min-h-11 items-center gap-2 text-text underline decoration-line underline-offset-4 focus-visible:outline-2 focus-visible:outline-accent"
    >
      {children}
    </a>
  );
}
