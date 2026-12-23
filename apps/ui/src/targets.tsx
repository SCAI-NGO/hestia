// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { Address, Button } from './components.tsx';

interface TargetsProps {
  /** Whose addresses they are, for screen readers. */
  of: string;
  targets: readonly { origin: string; approved: boolean }[];
  /** Every public address is allowed. */
  any: boolean;
  /** `*` for every address, as in the protocol. */
  everyAddress: string;
  busy: boolean;
  /** From `useSettled`. Before that, nothing is allowed. */
  settled: boolean;
  onApprove: (origin: string) => void;
  onEnd: (origin: string) => void;
}

/** Which addresses on the internet an app may call, and which it asks for. */
export function TargetList({ of, targets, any, everyAddress, ...rest }: TargetsProps) {
  const { busy, settled, onApprove, onEnd } = rest;
  /** The person is about to allow everything. */
  const [asked, setAsked] = useState(false);
  return (
    <>
      {targets.length > 0 && (
        <ul className="flex flex-col gap-3">
          {targets.map(({ origin, approved }) => (
            <li key={origin} className="flex flex-col gap-2 border-t border-line pt-3">
              <Address>{origin}</Address>
              <p className="text-sm">{approved ? 'Allowed' : 'The app asks for this'}</p>
              {approved ? (
                <Button
                  look="secondary"
                  disabled={busy}
                  aria-label={`Remove ${origin}`}
                  onClick={() => onEnd(origin)}
                >
                  Remove
                </Button>
              ) : (
                <div className="grid grid-cols-2 gap-3">
                  <Button
                    look="secondary"
                    disabled={busy}
                    aria-label={`Refuse ${origin}`}
                    onClick={() => onEnd(origin)}
                  >
                    Refuse
                  </Button>
                  <Button
                    disabled={busy}
                    aria-disabled={!settled}
                    aria-label={`Allow ${origin}`}
                    onClick={() => settled && onApprove(origin)}
                  >
                    Allow
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {any ? (
        <Button
          look="secondary"
          disabled={busy}
          aria-label={`Ask again for ${of}`}
          onClick={() => onEnd(everyAddress)}
        >
          Ask me for each address
        </Button>
      ) : asked ? (
        <>
          <p>
            The app can then call every address on the internet without asking you. A mistake in it
            could send what it knows to anyone.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Button look="secondary" disabled={busy} autoFocus onClick={() => setAsked(false)}>
              Cancel
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setAsked(false);
                onApprove(everyAddress);
              }}
            >
              Allow all
            </Button>
          </div>
        </>
      ) : (
        <Button
          look="secondary"
          disabled={busy}
          aria-label={`Allow any address for ${of}`}
          onClick={() => setAsked(true)}
        >
          Allow any address…
        </Button>
      )}
    </>
  );
}
