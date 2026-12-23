// SPDX-License-Identifier: AGPL-3.0-only
import { asFailure, Button, FormError, inputClass, labelClass, useForm } from 'hestia-ui';
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useRef,
  useState,
} from 'react';

/** Asks the program again how things stand, and shows it. */
export const Reload = createContext<() => Promise<void>>(async () => {});

/** One thing at a time, with its error. Afterwards everything is read again. `work` tells whether it went well. */
export function useWork() {
  const reload = useContext(Reload);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const work = useCallback(
    async (task: () => Promise<unknown>) => {
      setBusy(true);
      setFailure(null);
      try {
        await task();
        await reload();
        return true;
      } catch (error) {
        const failure = asFailure(error);
        setFailure(failure.message);
        if (failure.code === 'not_signed_in') await reload();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );
  return { busy, failure, work };
}

/** A form whose answer changes what the page shows. `then` comes after that was read again. */
export function useSend<T>(
  send: (value: (name: string) => string) => Promise<T>,
  then: (answer: T) => void = () => {},
  fields?: Record<string, string>,
) {
  const reload = useContext(Reload);
  return useForm(
    async (value) => {
      let answer: T;
      try {
        answer = await send(value);
      } catch (error) {
        if (asFailure(error).code === 'not_signed_in') await reload();
        throw error;
      }
      await reload();
      then(answer);
    },
    null,
    ...(fields ? [fields] : []),
  );
}

export const cardClass =
  'flex flex-col gap-3 rounded-[10px] border border-line bg-surface px-3 py-3';

export function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} tabIndex={-1} className="font-bold text-text outline-none">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A button that first says what it does, and does it on the second press. */
export function Confirm({
  label,
  name,
  question,
  yes,
  onYes,
}: {
  label: string;
  /** For screen readers, with what it is about. */
  name: string;
  question: string;
  yes: string;
  onYes: () => Promise<unknown>;
}) {
  const [asked, setAsked] = useState(false);
  const { busy, failure, work } = useWork();
  const box = useRef<HTMLDivElement>(null);
  const sayYes = async () => {
    // This button goes with what it removes, and a screen reader would be left nowhere.
    const heading = box.current?.closest('section')?.querySelector('h2');
    if (await work(onYes)) heading?.focus();
  };
  if (!asked) {
    return (
      <Button look="secondary" aria-label={name} onClick={() => setAsked(true)}>
        {label}
      </Button>
    );
  }
  return (
    <div ref={box} className="col-span-full flex flex-col gap-3">
      <p>{question}</p>
      {failure && <FormError>{failure}</FormError>}
      <div className="grid grid-cols-2 gap-3">
        <Button look="secondary" disabled={busy} onClick={() => setAsked(false)}>
          Keep
        </Button>
        <Button autoFocus disabled={busy} onClick={sayYes}>
          {yes}
        </Button>
      </div>
    </div>
  );
}

export function Select({
  label,
  children,
  ...select
}: { label: string } & Omit<ComponentProps<'select'>, 'id' | 'className'>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={`${labelClass} text-muted`}>
        {label}
      </label>
      <select {...select} id={id} className={inputClass}>
        {children}
      </select>
    </div>
  );
}

/** One of several, as high as a thumb needs. */
export function Choice({
  children,
  ...input
}: { children: ReactNode } & Omit<ComponentProps<'input'>, 'type' | 'className'>) {
  return (
    <label className="flex min-h-11 items-center gap-3 rounded-[10px] border border-line bg-surface-2 px-3 py-2 break-words text-text focus-within:border-accent">
      <input {...input} type="checkbox" className="size-5 shrink-0 accent-accent" />
      <span className="min-w-0">{children}</span>
    </label>
  );
}

/** A triangle with an exclamation mark. What it means is always beside it, as text. */
export function WarningSign({ degree }: { degree: 'red' | 'amber' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`size-5 shrink-0 ${degree === 'red' ? 'text-danger' : 'text-warning'}`}
    >
      <path
        d="M12 3.5 22 20.5H2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M12 10v5m0 2.2v.3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
