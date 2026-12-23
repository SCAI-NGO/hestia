// SPDX-License-Identifier: AGPL-3.0-only
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import type { Kept } from './app.ts';
import { Problem } from './connection.ts';

const Stored = v.object({ clientId: v.string(), refreshToken: v.string() });

/** What this computer remembers of one server: the access of `login`, never a password. */
export class Memory {
  readonly #folder: string;
  readonly #file: string;
  readonly #lock: string;

  constructor(origin: string, env: Record<string, string | undefined> = process.env) {
    this.#folder = join(env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'hestia-probe');
    const name = origin.replace(/[^\w.-]+/g, '_');
    this.#file = join(this.#folder, `${name}.json`);
    this.#lock = join(this.#folder, `${name}.lock`);
  }

  read(): Kept | undefined {
    try {
      return v.parse(Stored, JSON.parse(readFileSync(this.#file, 'utf8')));
    } catch {
      return undefined;
    }
  }

  readonly write = (kept: Kept): void => {
    // Whole or not at all: half a token would be a lost sign-in.
    const draft = `${this.#file}.new`;
    writeFileSync(draft, JSON.stringify(kept), { mode: 0o600 });
    renameSync(draft, this.#file);
  };

  forget(): void {
    rmSync(this.#file, { force: true });
  }

  /**
   * Keeps other runs against this server away until the process ends: they would use the same records, and a refresh
   * token used twice ends the access.
   */
  lock(): void {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    try {
      writeFileSync(this.#lock, String(process.pid), { flag: 'wx' });
    } catch {
      const other = Number(readFileSync(this.#lock, 'utf8'));
      if (isRunning(other)) {
        throw new Problem(`Another run against this server is going on (process ${other}).`);
      }
      writeFileSync(this.#lock, String(process.pid));
    }
    process.on('exit', () => rmSync(this.#lock, { force: true }));
  }
}

function isRunning(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
