// SPDX-License-Identifier: AGPL-3.0-only
import type { AuthState } from 'hestia-protocol';
import { useCallback, useEffect, useState } from 'react';
import { Approve } from './Approve.tsx';
import { asFailure, readState } from './api.ts';
import { BrandName, Button, FormError, Page } from './components.tsx';
import { Home } from './Home.tsx';
import { addressFor, isApprovalPage } from './route.ts';
import { Setup } from './Setup.tsx';
import { SignIn } from './SignIn.tsx';

/** Asks the server where things stand, and shows the page that fits. Each page calls `load` when it has changed that. */
export function App() {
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

  if (failure) {
    return (
      <Page title="This page could not be opened">
        <FormError>{failure}</FormError>
        <Button onClick={load}>Try again</Button>
      </Page>
    );
  }
  if (!state) return null;
  const pageFor = () => {
    if (state.signedIn && isApprovalPage(location)) return <Approve onDone={load} />;
    if (state.signedIn) return <Home username={state.username ?? ''} onDone={load} />;
    if (!state.needsSetup) return <SignIn justSetUp={justSetUp} onDone={load} />;
    const onDone = () => {
      setJustSetUp(true);
      return load();
    };
    return <Setup onDone={onDone} />;
  };
  return <BrandName value={state.brand.name}>{pageFor()}</BrandName>;
}
