// SPDX-License-Identifier: Apache-2.0

// How an app asks for the vault: made on the first device, taken over on the others, unlocked after every page load.
import { type Proof, shortestPassphrase, type Vault } from 'hestia-client';
import { type FormEvent, type ReactNode, useEffect, useId, useState } from 'react';

type Run = (work: () => Promise<void>) => void;

/** Stands where the note would be, until the vault is open. */
export function Locked({
  state,
  vault,
  busy,
  onEnter,
  onJoin,
}: {
  state: 'none' | 'locked' | 'join' | 'other';
  vault: Vault;
  busy: boolean;
  /** Runs what opens the vault, then shows the note. */
  onEnter: Run;
  onJoin: () => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [code, setCode] = useState('');
  const [hasPasskey, setHasPasskey] = useState(false);
  useEffect(() => {
    vault.hasPasskey().then(setHasPasskey, () => {});
  }, [vault]);

  if (state === 'locked') {
    return (
      <Form
        title="Unlock your note"
        onSubmit={() => onEnter(() => vault.unlock({ passphrase }))}
        busy={busy}
      >
        <Secret label="Passphrase" value={passphrase} onChange={setPassphrase} />
        <div className="buttons">
          <button type="submit" className="primary" disabled={busy}>
            Unlock
          </button>
          {hasPasskey && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onEnter(() => vault.unlock({ passkey: true }))}
            >
              Use the passkey
            </button>
          )}
        </div>
      </Form>
    );
  }

  if (state === 'other') {
    return (
      <Form
        title="Whose key is this?"
        onSubmit={() => onEnter(() => vault.moveHere({ passphrase }))}
        busy={busy}
      >
        <p>
          The key in this browser is for other data than you are signed in to now. If it is not
          yours, disconnect and use a browser profile of your own. If it is yours and your server is
          a new one, take it there.
        </p>
        <Secret label="Passphrase" value={passphrase} onChange={setPassphrase} />
        <button type="submit" className="primary" disabled={busy}>
          Take my key there
        </button>
      </Form>
    );
  }

  if (state === 'join') {
    const join = () =>
      code.trim().startsWith('hestia-device:')
        ? vault.join(code, passphrase)
        : vault.restore(code, passphrase);
    return (
      <Form title="Bring your key to this browser" onSubmit={() => onEnter(join)} busy={busy}>
        <p>
          On a device that has it, open “Your devices and keys” and let another device in. Or use
          the recovery key.
        </p>
        <Field label="Code or recovery key" value={code} onChange={setCode} />
        <Secret
          label="Passphrase for this browser"
          value={passphrase}
          onChange={setPassphrase}
          fresh
        />
        <button type="submit" className="primary" disabled={busy}>
          Join
        </button>
      </Form>
    );
  }

  const differ = again !== '' && again !== passphrase;
  return (
    <Form
      title="Choose a passphrase"
      busy={busy || passphrase !== again}
      onSubmit={() => onEnter(() => vault.create(passphrase))}
    >
      <p>
        It unlocks your note in this browser. Your server never gets it, and nobody can reset it.
        Take at least {shortestPassphrase} characters, best a few random words.
      </p>
      <Secret label="Passphrase" value={passphrase} onChange={setPassphrase} fresh />
      <Secret label="Passphrase again" value={again} onChange={setAgain} fresh />
      {differ && <p>The two are not the same yet.</p>}
      <div className="buttons">
        <button type="submit" className="primary" disabled={busy || passphrase !== again}>
          Create
        </button>
        <button type="button" disabled={busy} onClick={onJoin}>
          I have a note on another device
        </button>
      </div>
    </Form>
  );
}

/** What can be done about the key once the vault is open. Each step asks for the passphrase again. */
export function Devices({
  vault,
  busy,
  run,
  say,
}: {
  vault: Vault;
  busy: boolean;
  run: Run;
  say: (words: string) => void;
}) {
  const [passphrase, setPassphrase] = useState('');
  const [shown, setShown] = useState<{ label: string; text?: string; words: string } | null>(null);
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => {
    vault.passkeysWork().then(setPasskeys, () => {});
  }, [vault]);

  const act = (work: (proof: Proof) => Promise<void>) =>
    run(async () => {
      setShown(null);
      await work({ passphrase });
      setPassphrase('');
    });
  const recoveryKey = async (proof: Proof) => {
    const text = await vault.createRecoveryKey(proof).catch((error) => {
      // Its answer may have been lost, or it was to follow the one that ended when the others were signed out.
      const words =
        'No recovery key was made, and an older one may have ended. Make one as soon as your server answers.';
      setShown({ label: 'Recovery key', words });
      throw error;
    });
    const words =
      'Write it down and keep it safe. It is shown only now, and any older one has ended.';
    setShown({ label: 'Recovery key', text, words });
  };
  const deviceCode = async (proof: Proof) => {
    const { code } = await vault.createDeviceCode(proof);
    const words =
      'Enter it on the other device within ten minutes. It works once. Show it to nobody: it opens everything. A real app would draw it as a QR code.';
    setShown({ label: 'Code for the other device', text: code, words });
  };

  return (
    <details>
      <summary>Your devices and keys</summary>
      <Form busy={busy} onSubmit={() => act(deviceCode)}>
        <Secret label="Your passphrase" value={passphrase} onChange={setPassphrase} />
        <div className="buttons">
          <button type="submit" disabled={busy}>
            Let another device in
          </button>
          <button type="button" disabled={busy} onClick={() => act(recoveryKey)}>
            Make a recovery key
          </button>
          {passkeys && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                act(async (proof) => {
                  await vault.addPasskey(proof, 'Notes');
                  say(
                    'From now on the passkey unlocks your note here. Once a week the passphrase is asked for.',
                  );
                })
              }
            >
              Unlock with a passkey
            </button>
          )}
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() =>
              act(async (proof) => {
                await vault.removeOtherDevices(proof);
                // The old one ended with the old key, and without one a lost device would be the end.
                await recoveryKey(proof);
                say(
                  'All other devices are signed out, and what you write from now on they cannot read.',
                );
              })
            }
          >
            Sign out all other devices
          </button>
        </div>
        {shown && (
          <>
            {shown.text && <Field label={shown.label} value={shown.text} />}
            <p>{shown.words}</p>
          </>
        )}
      </Form>
    </details>
  );
}

function Form({
  title,
  busy,
  onSubmit,
  children,
}: {
  title?: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      {title && <h2>{title}</h2>}
      {children}
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  ...more
}: {
  label: string;
  value: string;
  /** Without it the text can only be read. */
  onChange?: (value: string) => void;
  type?: string;
  autoComplete?: string;
}) {
  const id = useId();
  return (
    <>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        readOnly={!onChange}
        onChange={(event) => onChange?.(event.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        {...more}
      />
    </>
  );
}

/** `fresh` tells password managers that it is a new one. */
const Secret = ({
  fresh = false,
  ...field
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  fresh?: boolean;
}) => (
  <Field {...field} type="password" autoComplete={fresh ? 'new-password' : 'current-password'} />
);
