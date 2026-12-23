// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { openDatabase } from './migrate.ts';

// Times are Unix seconds. `audit_log` refers to nothing, so that it outlives what it names.
const schema = `
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value BLOB NOT NULL
  ) STRICT;
  CREATE TABLE organisations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES organisations,
    username TEXT NOT NULL UNIQUE,
    opaque_record TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
    status TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE spaces (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES organisations,
    owner_user_id TEXT NOT NULL REFERENCES users
  ) STRICT;
  CREATE TABLE sessions (
    token_hash BLOB PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE clients (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    domain TEXT NOT NULL,
    origin TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    approved_at INTEGER
  ) STRICT;
  CREATE INDEX clients_pending ON clients (created_at) WHERE approved_at IS NULL;
  CREATE TABLE grants (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL REFERENCES clients,
    user_id TEXT NOT NULL REFERENCES users,
    space_id TEXT NOT NULL REFERENCES spaces,
    domain TEXT NOT NULL,
    scopes TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    revoked_at INTEGER
  ) STRICT;
  CREATE TABLE codes (
    hash BLOB PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES grants,
    challenge TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE refresh_tokens (
    hash BLOB PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES grants,
    created_at INTEGER NOT NULL,
    used_at INTEGER
  ) STRICT;
  CREATE INDEX refresh_tokens_grant ON refresh_tokens (grant_id);
  CREATE TABLE audit_log (
    id TEXT PRIMARY KEY,
    at INTEGER NOT NULL,
    org_id TEXT NOT NULL,
    actor_user_id TEXT,
    event TEXT NOT NULL
  ) STRICT;
`;

// The old signing key goes: tokens have a key of another kind since (docs/adr/0025), and live ten minutes at most.
const repeatedRenewals = `
  ALTER TABLE refresh_tokens ADD COLUMN replaced_by BLOB;
  DELETE FROM settings WHERE key = 'signing_key';
`;

// `enrol_*` until the program at home has fetched its credential, `credential_hash` from then on.
const homes = `
  CREATE TABLE homes (
    id TEXT PRIMARY KEY,
    owner_user_id TEXT NOT NULL REFERENCES users,
    name TEXT NOT NULL,
    enrol_hash BLOB UNIQUE,
    enrol_expires_at INTEGER,
    credential_hash BLOB UNIQUE,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX homes_owner ON homes (owner_user_id);
`;

// One row for each address, as an app has asked for it. `*` stands for every public one.
const proxyTargets = `
  CREATE TABLE proxy_targets (
    user_id TEXT NOT NULL REFERENCES users,
    domain TEXT NOT NULL,
    origin TEXT NOT NULL,
    asked_at INTEGER NOT NULL,
    approved_at INTEGER,
    PRIMARY KEY (user_id, domain, origin)
  ) STRICT, WITHOUT ROWID;
`;

// `user_id` where the link is for an account there is. `created_by` is null from the command line. What the log is about
// comes as an ID, so that no name outlives its account.
const people = `
  ALTER TABLE users ADD COLUMN removed_at INTEGER;
  ALTER TABLE audit_log ADD COLUMN subject_user_id TEXT;
  CREATE TABLE invitations (
    id TEXT PRIMARY KEY,
    org_id TEXT NOT NULL REFERENCES organisations,
    secret_hash BLOB NOT NULL UNIQUE,
    username TEXT,
    role TEXT NOT NULL CHECK (role IN ('member', 'admin')),
    user_id TEXT REFERENCES users,
    created_by TEXT REFERENCES users,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
`;

// How much this person may store. Null: what the server allows everybody.
const limits = 'ALTER TABLE users ADD COLUMN limit_bytes INTEGER;';

/** The database of the installation: who exists, which apps may do what. */
export function openControl(dataDir: string): Database {
  return openDatabase(dataDir, 'control.sqlite', [
    schema,
    repeatedRenewals,
    homes,
    proxyTargets,
    people,
    limits,
  ]);
}
