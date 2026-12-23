// SPDX-License-Identifier: AGPL-3.0-only
import type { Database } from 'bun:sqlite';
import type { AppRef, ConnectedApps } from 'hestia-protocol';
import { forgetTargetsWithoutApp } from '../targets/targets.ts';

/**
 * The apps this person has let in. An app is an address and a domain here, as on the approval page: each browser
 * registers anew, and nobody could tell those entries apart.
 */
export function connectedApps(control: Database, userId: string): ConnectedApps['apps'] {
  return control
    .query<ConnectedApps['apps'][number], [string]>(
      // Every name is the app's own claim, so one is as good as another.
      `SELECT max(clients.name) AS appName, clients.origin, grants.domain,
         min(grants.created_at) AS since, count(*) AS connections
       FROM grants JOIN clients ON clients.id = grants.client_id
       WHERE grants.user_id = ? AND grants.revoked_at IS NULL
         AND EXISTS (SELECT 1 FROM refresh_tokens WHERE grant_id = grants.id)
       GROUP BY clients.origin, grants.domain ORDER BY since, clients.origin, grants.domain`,
    )
    .all(userId);
}

/** Ends every access this person has given the app, on all devices and with those it has not picked up yet. */
export function endApp(
  control: Database,
  userId: string,
  { origin, domain }: AppRef,
  seconds: number,
): void {
  control
    .query(
      `UPDATE grants SET revoked_at = ?
       WHERE user_id = ? AND domain = ? AND revoked_at IS NULL
         AND client_id IN (SELECT id FROM clients WHERE origin = ?)`,
    )
    .run(seconds, userId, domain, origin);
  forgetTargetsWithoutApp(control, userId, domain);
}
