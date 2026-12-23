// SPDX-License-Identifier: Apache-2.0

import {
  type Hestia,
  type HestiaErrorCode,
  shortestPassphrase,
  type VaultState,
} from 'hestia-client';
import { useContext, useEffect, useRef, useState } from 'react';
import { CarefulButton, Field, Panel, Refresh, type Task, useTask } from '../components.tsx';
import { Told } from '../sdk/errors.ts';
import { type Offer, offerDeviceCode, proofOf } from '../sdk/vault.ts';
import source from '../sdk/vault.ts?raw';
import { QrCode, QrScanner } from './QrCode.tsx';

interface Props {
  hestia: Hestia;
  task: Task;
}

export function Vault({
  hestia,
  state,
  device,
  ended,
}: {
  hestia: Hestia;
  state: VaultState;
  device: number;
  /** After `key_changed` the passphrase opens only the old key, after `other_vault` one for other data. */
  ended: HestiaErrorCode | undefined;
}) {
  const task = useTask();
  return (
    <Panel
      title="Vault"
      intro="It holds the key that encrypts everything here. The server never has it. Each device protects it with a passphrase of its own."
      sources={{ 'src/sdk/vault.ts': source }}
    >
      {state === 'none' && <Begin hestia={hestia} task={task} fresh />}
      {state === 'locked' && <Locked hestia={hestia} task={task} ended={ended} />}
      {state === 'unlocked' && <Open hestia={hestia} task={task} device={device} />}
      {task.outcome}
    </Panel>
  );
}

const ways = {
  create: { label: 'First device', action: 'Create the vault' },
  join: { label: 'Another device has it', action: 'Add this device' },
  restore: { label: 'Recovery key', action: 'Restore the vault' },
} as const;

/** `fresh`: nothing is on this device yet, so it may be the first one. */
function Begin({ hestia, task, fresh }: Props & { fresh: boolean }) {
  const refresh = useContext(Refresh);
  const [way, setWay] = useState<keyof typeof ways>(fresh ? 'create' : 'join');
  const [code, setCode] = useState('');
  const [scanning, setScanning] = useState(false);
  const chosen = useNewPassphrase('Passphrase for this device');
  const begin = () =>
    task.run(async () => {
      const passphrase = chosen.read();
      if (way === 'create') await hestia.vault.create(passphrase);
      if (way === 'join') await hestia.vault.join(code.trim(), passphrase);
      if (way === 'restore') await hestia.vault.restore(code.trim(), passphrase);
      await refresh();
      return way === 'create'
        ? 'The vault is open. Make a recovery key next: without one, losing this device means losing everything.'
        : 'This device has the key now, and the vault is open.';
    });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!task.busy) begin();
      }}
    >
      <fieldset className="choice">
        <legend className="label">Where is your key?</legend>
        {Object.entries(ways)
          .filter(([name]) => fresh || name !== 'create')
          .map(([name, { label }]) => (
            <label key={name}>
              <input
                type="radio"
                name="way"
                checked={way === name}
                onChange={() => {
                  setWay(name as keyof typeof ways);
                  setCode('');
                  setScanning(false);
                }}
              />
              {label}
            </label>
          ))}
      </fieldset>
      {way !== 'create' && (
        <Field
          label={way === 'join' ? 'Code from the other device' : 'Your recovery key'}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoComplete="off"
          {...(way === 'join' && {
            hint: 'There, open “Manage the vault” and choose “Add a device”.',
          })}
        />
      )}
      {way === 'join' &&
        (scanning ? (
          <QrScanner
            onFound={(text) => {
              setCode(text);
              setScanning(false);
            }}
            onClose={() => setScanning(false)}
          />
        ) : (
          <button type="button" onClick={() => setScanning(true)}>
            Scan the QR code
          </button>
        ))}
      {chosen.fields}
      <button type="submit" className="primary" disabled={task.busy}>
        {ways[way].action}
      </button>
    </form>
  );
}

function Locked({ hestia, task, ended }: Props & { ended: HestiaErrorCode | undefined }) {
  const refresh = useContext(Refresh);
  const passkey = usePasskey(hestia);
  const [passphrase, setPassphrase] = useState('');
  const unlock = (typed: string) =>
    task.run(async () => {
      await hestia.vault.unlock(proofOf(typed));
      await refresh();
      return undefined;
    });
  const move = () =>
    task.run(async () => {
      await hestia.vault.moveHere({ passphrase });
      await hestia.vault.unlock({ passphrase });
      await refresh();
      return 'The vault belongs to this server and account now.';
    });
  return (
    <>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!task.busy && passphrase) unlock(passphrase);
        }}
      >
        <Field
          label="Passphrase of this device"
          type="password"
          autoComplete="current-password"
          value={passphrase}
          onChange={(event) => setPassphrase(event.target.value)}
        />
        <div className="buttons">
          <button type="submit" className="primary" disabled={task.busy || !passphrase}>
            Unlock
          </button>
          {passkey.exists && (
            <button type="button" disabled={task.busy} onClick={() => unlock('')}>
              Unlock with the passkey
            </button>
          )}
        </div>
        {ended === 'other_vault' && (
          <div className="decision">
            <p>
              Either somebody else used this browser before you: then leave their vault alone, and
              use a browser profile of your own. Or it is your vault, and the server was set up
              anew: then type its passphrase above.
            </p>
            <button type="button" disabled={task.busy || !passphrase} onClick={move}>
              It is mine: move my vault here
            </button>
          </div>
        )}
      </form>
      <details open={ended === 'key_changed'}>
        <summary>Passphrase forgotten, or the key changed?</summary>
        <div className="stack">
          <Begin hestia={hestia} task={task} fresh={false} />
          <Forget hestia={hestia} task={task} />
        </div>
      </details>
    </>
  );
}

function Open({ hestia, task, device }: Props & { device: number }) {
  const refresh = useContext(Refresh);
  return (
    <>
      <div className="row">
        <p>
          The vault is <strong>open</strong>, until you lock it or reload the page.
        </p>
        <button
          type="button"
          disabled={task.busy}
          onClick={() =>
            task.run(async () => {
              hestia.vault.lock();
              await refresh();
              return 'Locked. The key is no longer in memory.';
            })
          }
        >
          Lock
        </button>
      </div>
      <details>
        <summary>Manage the vault</summary>
        <Manage hestia={hestia} task={task} device={device} />
      </details>
    </>
  );
}

function Manage({ hestia, task, device }: Props & { device: number }) {
  const passkey = usePasskey(hestia);
  const [passphrase, setPassphrase] = useState('');
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const closing = useRef<AbortController>(undefined);
  const chosen = useNewPassphrase('New passphrase');
  // The code must not stay valid after its window has gone.
  useEffect(() => () => closing.current?.abort(), []);

  const proof = () => proofOf(passphrase);
  const disabled = task.busy || (!passphrase && !passkey.exists);

  const addDevice = () =>
    task.run(async () => {
      closing.current?.abort();
      const mine = new AbortController();
      closing.current = mine;
      const made = await offerDeviceCode(hestia, proof(), { signal: mine.signal });
      setOffer(made);
      made.ended.then(
        (how) => {
          if (how === 'cancelled') return;
          setOffer(null);
          task.run(async () =>
            how === 'used'
              ? 'The new device has the key.'
              : 'The code has run out. Make a new one if you still need it.',
          );
        },
        () => setOffer(null),
      );
      return undefined;
    });
  const makeRecoveryKey = async () => setRecoveryKey(await hestia.vault.createRecoveryKey(proof()));

  return (
    <div className="stack">
      <Field
        label="Passphrase, to show that it is you"
        type="password"
        autoComplete="current-password"
        value={passphrase}
        onChange={(event) => setPassphrase(event.target.value)}
        hint={
          passkey.exists
            ? 'Everything below needs it. Leave it empty to use your passkey.'
            : 'Everything below needs it, also while the vault is open.'
        }
      />

      <h3>Another device</h3>
      {offer ? (
        <div className="decision">
          <p>
            Scan this on the new device, or copy the code there. It works once, for ten minutes.
            Show it to nobody: whoever has it can read everything.
          </p>
          <QrCode text={offer.code} />
          <p className="code">{offer.code}</p>
          <button
            type="button"
            onClick={() => {
              closing.current?.abort();
              setOffer(null);
            }}
          >
            Take the code back
          </button>
        </div>
      ) : (
        <button type="button" disabled={disabled} onClick={addDevice}>
          Add a device
        </button>
      )}
      <CarefulButton
        label="Remove all other devices"
        warning="Every other device loses its access, and this vault gets a new key. They have to be added again, and Hestia asks for your password first. What they have read already stays with them. Your old recovery key stops working; you get a new one here."
        disabled={disabled}
        onConfirm={() =>
          task.run(async () => {
            await hestia.vault.removeOtherDevices(proof());
            await makeRecoveryKey();
            return 'Only this device has access now.';
          })
        }
      />

      <h3>If all devices are lost</h3>
      {recoveryKey ? (
        <div className="decision">
          <p>
            Write this down and keep it safe. It is shown only once, and replaces any earlier one.
          </p>
          <p className="code">{recoveryKey}</p>
          <button type="button" onClick={() => setRecoveryKey(null)}>
            I have written it down
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            task.run(async () => {
              await makeRecoveryKey();
              return undefined;
            })
          }
        >
          Make a new recovery key
        </button>
      )}

      <h3>Unlocking this device</h3>
      {passkey.exists ? (
        <button
          type="button"
          disabled={task.busy}
          onClick={() =>
            task.run(async () => {
              await hestia.vault.removePasskey();
              await passkey.ask();
              return 'The passkey no longer opens this vault.';
            })
          }
        >
          Remove the passkey
        </button>
      ) : (
        <>
          <button
            type="button"
            disabled={disabled || !passkey.works}
            onClick={() =>
              task.run(async () => {
                await hestia.vault.addPasskey(proof(), `Playground, device ${device}`);
                await passkey.ask();
                return 'The passkey opens this vault now. Once a week the passphrase is asked for all the same.';
              })
            }
          >
            Add a passkey
          </button>
          {!passkey.works && (
            <p className="hint">This browser cannot open a vault with a passkey (WebAuthn PRF).</p>
          )}
        </>
      )}
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled) return;
          task.run(async () => {
            await hestia.vault.changePassphrase(proof(), chosen.read());
            chosen.clear();
            setPassphrase('');
            return 'This device has a new passphrase. The others keep theirs.';
          });
        }}
      >
        {chosen.fields}
        <button type="submit" disabled={disabled}>
          Change the passphrase
        </button>
      </form>
      <Forget hestia={hestia} task={task} />
    </div>
  );
}

function Forget({ hestia, task }: Props) {
  const refresh = useContext(Refresh);
  return (
    <CarefulButton
      label="Remove the vault from this device"
      warning="This device loses the key. To read your data here again you need another device or your recovery key. If you have neither, the data is lost for good."
      disabled={task.busy}
      onConfirm={() =>
        task.run(async () => {
          await hestia.vault.forget();
          await refresh();
          return 'This device no longer has the key.';
        })
      }
    />
  );
}

function usePasskey({ vault }: Hestia) {
  const [passkey, setPasskey] = useState({ works: false, exists: false });
  const ask = async () => {
    const [works, exists] = await Promise.all([vault.passkeysWork(), vault.hasPasskey()]);
    setPasskey({ works, exists });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once; whoever changes it asks again
  useEffect(() => {
    // Without an answer the passphrase still works.
    ask().catch(() => {});
  }, []);
  return { ...passkey, ask };
}

/** Typed twice, since nobody can tell a person later what they have mistyped. */
function useNewPassphrase(label: string) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  return {
    read: () => {
      if (first !== second) throw new Told('The two passphrases differ.');
      return first;
    },
    clear: () => {
      setFirst('');
      setSecond('');
    },
    fields: (
      <>
        <Field
          label={label}
          type="password"
          autoComplete="new-password"
          value={first}
          onChange={(event) => setFirst(event.target.value)}
          hint={`At least ${shortestPassphrase} characters. Use a different one than for Hestia: that one is not a key.`}
        />
        <Field
          label="The same again"
          type="password"
          autoComplete="new-password"
          value={second}
          onChange={(event) => setSecond(event.target.value)}
        />
      </>
    ),
  };
}
