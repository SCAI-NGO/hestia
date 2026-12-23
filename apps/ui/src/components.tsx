// SPDX-License-Identifier: AGPL-3.0-only

// The shapes are those of Kumbukumbu's sign-in (web/src/components/form.tsx, commit 6f81632).
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
} from 'react';
import { Preferences } from './preferences.tsx';

/** The name people see, as the server gives it. */
export const BrandName = createContext('');

/** Small capitals above a field or a fact. */
export const labelClass = 'font-mono text-[0.6875rem] uppercase tracking-[0.08em]';

/** The frame of every page. `aside` stands at the end of its first line. It takes the focus when it appears, so that a screen reader reads where one is now. */
export function Page({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const brand = useContext(BrandName);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = brand ? `${title} · ${brand}` : title;
  }, [title, brand]);
  // Before the page is painted: a moment later it would take the focus from a field someone has already tapped.
  useLayoutEffect(() => heading.current?.focus(), []);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-6 px-4 py-10">
      <header>
        <div className="flex items-center justify-between gap-3">
          {brand && <p className={`${labelClass} break-words text-accent-text`}>{brand}</p>}
          {aside}
        </div>
        <h1
          ref={heading}
          tabIndex={-1}
          className="mt-2 text-[1.75rem] leading-tight font-bold break-words text-text outline-none"
        >
          {title}
        </h1>
      </header>
      {children}
      <footer>
        <Preferences />
      </footer>
    </main>
  );
}

export const inputClass =
  'h-12 w-full rounded-[10px] border border-line bg-surface px-3 text-base text-text placeholder:text-dim focus:border-accent focus:outline-none aria-invalid:border-danger';

/** A labelled input. `hint` and `error` are read together with it. */
export function Field({
  label,
  hint,
  error,
  mono = false,
  ...input
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  mono?: boolean;
} & Omit<ComponentProps<'input'>, 'id' | 'className'>) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={`${labelClass} text-muted`}>
        {label}
      </label>
      {/* 16 px text, so that iOS doesn't zoom in; 48 px high for the thumb. */}
      <input
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        required
        {...input}
        id={id}
        aria-invalid={error !== undefined}
        aria-describedby={described || undefined}
        className={`${inputClass} ${mono ? 'font-mono' : ''}`}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted">
          {hint}
        </p>
      )}
    </div>
  );
}

const buttonClass = {
  primary:
    'min-h-12 rounded-[12px] bg-accent font-medium text-on-accent focus-visible:outline-offset-2',
  secondary: 'min-h-11 rounded-[10px] border border-line bg-surface-2 text-text',
};

export function Button({
  look = 'primary',
  ...button
}: { look?: keyof typeof buttonClass } & Omit<ComponentProps<'button'>, 'className'>) {
  return (
    <button
      type="button"
      {...button}
      className={`w-full px-4 focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40 aria-disabled:opacity-40 ${buttonClass[look]}`}
    />
  );
}

/** An error that belongs to no field. */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-[10px] border border-line bg-surface-2 px-3 py-2 break-words text-text"
    >
      {children}
    </p>
  );
}

/**
 * An address or a domain, always whole: people decide by it. It breaks only where a line of its own is too short, and
 * no two letters are joined into one shape.
 */
export function Address({ large = false, children }: { large?: boolean; children: string }) {
  return (
    <span
      className={`inline-block max-w-full font-mono break-all text-text [font-variant-ligatures:none] ${large ? 'text-lg' : ''}`}
    >
      {children}
    </span>
  );
}
