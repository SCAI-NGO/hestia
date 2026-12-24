// SPDX-License-Identifier: AGPL-3.0-only

// For whoever runs the server. All but `restore` work beside the running server, on the same data.
import type { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { backUp } from './backup/backup.ts';
import { CannotRestore, refuseHalfRestored, restore } from './backup/restore.ts';
import { BadArchive } from './backup/tar.ts';
import { readBackup, verify } from './backup/verify.ts';
import { type Config, loadConfig } from './config.ts';
import { openControl } from './db/control.ts';
import { TenantPool } from './db/pool.ts';
import { ApiError } from './http/errors.ts';
import { People } from './people/people.ts';

process.umask(0o077);

const usage = `Usage:
  bun src/cli.ts people            who has an account here
  bun src/cli.ts link <username>   a link with which this person sets a new password
  bun src/cli.ts backup > <file>   everything, as one archive; the server goes on working
  bun src/cli.ts verify            whether the data here is whole and unchanged
  bun src/cli.ts verify - < <file> the same for a backup
  bun src/cli.ts restore < <file>  puts a backup in the place of an empty server, which must be stopped;
                                   with --replace also in the place of one in use, which is put aside`;

/** What goes wrong in a way the operator can do something about. */
class Fault extends Error {}

function within<T>(config: Config, run: (control: Database) => T): T {
  // Opening it would make a new one, and the answer would be about that.
  if (!existsSync(join(config.dataDir, 'control.sqlite'))) {
    throw new Fault('There is no Hestia in this folder.');
  }
  refuseHalfRestored(config.dataDir);
  const control = openControl(config.dataDir);
  try {
    return run(control);
  } finally {
    control.close();
  }
}

function people(config: Config): void {
  const all = within(config, (control) =>
    control
      .query<{ username: string; role: string; status: string }, []>(
        'SELECT username, role, status FROM users ORDER BY username',
      )
      .all(),
  );
  for (const { username, role, status } of all) console.log(`${username}\t${role}\t${status}`);
}

function link(config: Config, username: string): void {
  within(config, (control) => {
    const tenants = new TenantPool(config.dataDir);
    try {
      const { link, expiresAt } = new People({
        config,
        control,
        tenants,
        now: Date.now,
      }).renewByName(username);
      console.log(link);
      console.log(`It works once, until ${new Date(expiresAt * 1000).toISOString()}.`);
      console.log('Using it ends every sign-in and every app access of this person.');
    } finally {
      tenants.close();
    }
  });
}

const amount = (files: readonly { size: number }[]) =>
  `${files.length} files, ${(files.reduce((sum, { size }) => sum + size, 0) / 1e6).toFixed(1)} MB`;
const day = (seconds: number) => new Date(seconds * 1000).toISOString();

/** The archive goes to the output, so that nothing has to be mounted. Whatever else there is to say goes beside it. */
async function backup(config: Config): Promise<void> {
  if (process.stdout.isTTY) throw new Fault('Send the backup into a file: … backup > hestia.tar');
  within(config, () => {});
  const output = Bun.stdout.writer();
  const { manifest, damaged } = await backUp({
    dataDir: config.dataDir,
    version: config.version,
    now: Date.now,
    write: async (piece) => {
      output.write(piece);
      await output.flush();
    },
  });
  await output.end();
  // Only now: until the last byte was taken there is no backup.
  within(config, (control) =>
    control
      .query("INSERT OR REPLACE INTO settings (key, value) VALUES ('last_backup', ?)")
      .run(Buffer.from(String(manifest.at))),
  );
  console.error(`Backed up: ${amount(manifest.files)}.`);
  if (damaged > 0) {
    console.error(`${damaged} files were damaged before. They are in the backup as they are.`);
    console.error('To see which: bun src/cli.ts verify');
  }
  console.error('It holds the sign-in keys of this server: keep it where nobody else gets it.');
}

async function check(config: Config, ofBackup: boolean): Promise<void> {
  if (ofBackup) {
    const { at, hestia, files } = await readBackup(Bun.stdin.stream());
    console.log(`The backup is whole: ${amount(files)}, of ${day(at)}, by Hestia ${hestia}.`);
    return;
  }
  within(config, () => {});
  const { databases, files, problems } = await verify(config.dataDir);
  for (const problem of problems) console.log(problem);
  console.log(`Checked ${databases} databases and ${files} files: ${problems.length} problems.`);
  if (problems.length > 0) process.exitCode = 1;
}

async function bringBack(config: Config, replace: boolean): Promise<void> {
  if (process.stdin.isTTY) throw new Fault('Give the backup as input: … restore < hestia.tar');
  const { manifest, before, problems } = await restore({
    dataDir: config.dataDir,
    source: Bun.stdin.stream(),
    replace,
    now: Date.now,
  });
  console.log(`Restored: ${amount(manifest.files)}, as of ${day(manifest.at)}.`);
  for (const problem of problems) console.log(`Was so when the backup was made: ${problem}`);
  if (before) console.log(`What was here before is in ${before}. Delete it once all is well.`);
  console.log(`
Now start the server. Everybody signs in again and connects their apps again; what a device still has comes back with it.
Then look through what may have changed since the backup, for it is as it was then:
  - who has an account, who is an admin, who was suspended or removed
  - passwords: one that was changed since is the old one again
  - home links and the addresses apps may call`);
}

const [command, argument, ...rest] = process.argv.slice(2);
/** By command: what to do with the argument, or undefined if it cannot have this one. */
const commands: Record<string, ((config: Config) => unknown) | undefined> = {
  people: argument === undefined ? people : undefined,
  link: argument ? (config) => link(config, argument) : undefined,
  backup: argument === undefined ? backup : undefined,
  verify:
    argument === undefined || argument === '-'
      ? (config) => check(config, argument === '-')
      : undefined,
  restore:
    argument === undefined || argument === '--replace'
      ? (config) => bringBack(config, argument === '--replace')
      : undefined,
};
const isKnown = rest.length === 0 && command !== undefined && Object.hasOwn(commands, command);
const run = isKnown ? commands[command] : undefined;
if (!run) {
  console.error(usage);
  process.exit(1);
}
try {
  await run(loadConfig(process.env));
} catch (error) {
  const isTold = [ApiError, Fault, CannotRestore, BadArchive].some((kind) => error instanceof kind);
  console.error(isTold ? (error as Error).message : error);
  process.exitCode = 1;
}
