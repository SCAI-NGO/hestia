// SPDX-License-Identifier: AGPL-3.0-only

// For whoever runs the server: `bun src/cli.ts people` and `bun src/cli.ts link <username>`. It works beside the
// running server, on the same database.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.ts';
import { openControl } from './db/control.ts';
import { TenantPool } from './db/pool.ts';
import { ApiError } from './http/errors.ts';
import { People } from './people/people.ts';

process.umask(0o077);

const usage = `Usage:
  bun src/cli.ts people            who has an account here
  bun src/cli.ts link <username>   a link with which this person sets a new password`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const [command, username, ...rest] = process.argv.slice(2);
if (rest.length > 0 || !(command === 'link' ? username : command === 'people' && !username)) {
  fail(usage);
}
const config = loadConfig(process.env);
// Opening it would make a new one, and the answer would be about that.
if (!existsSync(join(config.dataDir, 'control.sqlite'))) fail('There is no Hestia in this folder.');
const control = openControl(config.dataDir);
const tenants = new TenantPool(config.dataDir);
try {
  if (command === 'link') {
    const people = new People({ config, control, tenants, now: Date.now });
    const { link, expiresAt } = people.renewByName(username ?? '');
    console.log(link);
    console.log(`It works once, until ${new Date(expiresAt * 1000).toISOString()}.`);
    console.log('Using it ends every sign-in and every app access of this person.');
  } else {
    const all = control
      .query<{ username: string; role: string; status: string }, []>(
        'SELECT username, role, status FROM users ORDER BY username',
      )
      .all();
    for (const { username, role, status } of all) console.log(`${username}\t${role}\t${status}`);
  }
} catch (error) {
  if (!(error instanceof ApiError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  tenants.close();
  control.close();
}
