// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import { newId, openDatabase } from './migrate.ts';

// `received_day` is set on deletion markers only, for their expiry: a record has no other time.
const schema = `
  CREATE TABLE meta (
    epoch TEXT NOT NULL
  ) STRICT;
  CREATE TABLE sequences (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    last INTEGER NOT NULL,
    PRIMARY KEY (space, domain)
  ) STRICT;
  CREATE TABLE records (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    collection BLOB NOT NULL,
    id BLOB NOT NULL,
    rev INTEGER NOT NULL,
    seq INTEGER NOT NULL,
    deleted INTEGER NOT NULL,
    envelope INTEGER NOT NULL,
    body BLOB NOT NULL,
    received_day INTEGER,
    PRIMARY KEY (space, domain, collection, id)
  ) STRICT;
  CREATE INDEX records_feed ON records (space, domain, seq);
  CREATE TABLE envelopes (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    label TEXT NOT NULL,
    body BLOB NOT NULL,
    expires_at INTEGER,
    PRIMARY KEY (space, domain, label)
  ) STRICT;
  CREATE TABLE blobs (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    id BLOB NOT NULL,
    size INTEGER NOT NULL,
    sha256 BLOB NOT NULL,
    PRIMARY KEY (space, domain, id)
  ) STRICT;
  CREATE TABLE usage (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    records INTEGER NOT NULL,
    PRIMARY KEY (space, domain)
  ) STRICT;
`;

// Revisions come from a counter, not from the envelope itself: one that is deleted and made again under the same label
// would otherwise start at 1 again, and a device that knows the old one would replace the new one unawares.
const envelopeRevisions = `
  ALTER TABLE envelopes ADD COLUMN rev INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE sequences ADD COLUMN envelopes INTEGER NOT NULL DEFAULT 1;
`;

// An upload has a row as long as it is not complete. How far it is, its file knows.
const uploads = `
  ALTER TABLE blobs ADD COLUMN day INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE uploads (
    space TEXT NOT NULL,
    domain TEXT NOT NULL,
    id BLOB NOT NULL,
    size INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    PRIMARY KEY (space, domain, id)
  ) STRICT;
`;

/** The database of one organisation, in a folder of its own. */
export function openTenant(folder: string): Database {
  // The epoch is made in the step that makes the database, so that neither exists without the other.
  // An ID is base64url, so it needs no escaping.
  return openDatabase(folder, 'data.sqlite', [
    `${schema} INSERT INTO meta (epoch) VALUES ('${newId()}');`,
    envelopeRevisions,
    uploads,
  ]);
}
