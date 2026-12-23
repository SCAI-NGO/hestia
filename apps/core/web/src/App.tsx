// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { asFailure, BrandName, Button, FormError, Page } from 'hestia-ui';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Approve } from './Approve.tsx';
import { readState } from './api.ts';
import { Home } from './Home.tsx';
import { Join } from './Join.tsx';
import { People } from './People.tsx';
import { addressFor, isApprovalPage, isJoinPage, isPeoplePage } from './route.ts';
import { Setup } from './Setup.tsx';
import { SignIn } from './SignIn.tsx';

/** Asks the server where things stand, and shows the page that fits. Each page calls `load` when it has changed that. */
export function App() {
  const { t } = useTranslation();
  const [state, setState] = useState<AuthState | null>(null);
  const [justSetUp, setJustSetUp] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async (): Promise<AuthState | null> => {
    try {
      const state = await readState();
      history.replaceState(null, '', addressFor(state, location));
      setState(state);
      if (state.signedIn) setJustSetUp(false);
      setFailure(null);
      return state;
    } catch (error) {
      setFailure(asFailure(error).message);
      return null;
    }
  }, []);
  useEffect(() => void load(), [load]);
  // Another link opened in the same tab changes only what is behind the #, and the page stays.
  useEffect(() => {
    const again = () => void load();
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, [load]);

  if (failure) {
    return (
      <Page title={t('ui.cannotOpen')}>
        <FormError>{failure}</FormError>
        <Button onClick={load}>{t('ui.tryAgain')}</Button>
      </Page>
    );
  }
  if (!state) return null;
  const onAccount = () => {
    setJustSetUp(true);
    return load();
  };
  const pageFor = () => {
    if (!state.needsSetup && isJoinPage(location)) {
      const secret = location.hash.slice(1);
      return <Join key={secret} secret={secret} signedInAs={state.username} onDone={onAccount} />;
    }
    if (state.signedIn && isPeoplePage(location)) return <People onSignedOut={load} />;
    if (state.signedIn && isApprovalPage(location)) return <Approve onDone={load} />;
    if (state.signedIn) return <Home state={state} onDone={load} />;
    if (!state.needsSetup) return <SignIn justSetUp={justSetUp} onDone={load} />;
    return <Setup onDone={onAccount} />;
  };
  return <BrandName value={state.brand.name}>{pageFor()}</BrandName>;
}
