// SPDX-License-Identifier: AGPL-3.0-only

// Who shares this server. The process is that of Chatsundere's apps/auth-service (src/routes/admin and the joining, at
// commit 0fab153), without its keys: here an account opens nothing (docs/adr/0006, 0039).
import type { Database } from 'bun:sqlite';
import type {
  InvitationLink,
  JoinDetails,
  NewInvitation,
  People as PeopleAnswer,
  PeopleEvent,
  PersonChange,
  PersonState,
  Role,
} from 'hestia-protocol';
import type { AppDeps } from '../app.ts';
import { addPerson, graceSeconds, normaliseUsername } from '../auth/people.ts';
import { createSession, endSessions } from '../auth/sessions.ts';
import { newId } from '../db/migrate.ts';
import { ApiError } from '../http/errors.ts';
import { hash, newSecret } from '../oauth/tokens.ts';

const daySeconds = 24 * 60 * 60;
const logSeconds = 365 * daySeconds;
const logLength = 100;

/** Links nobody has used in time, and what admins did, after a year. `now` in seconds. */
export function forgetOldInvitationsAndEvents(control: Database, now: number): void {
  control.query('DELETE FROM invitations WHERE expires_at <= ?').run(now);
  control
    .query("DELETE FROM audit_log WHERE at < ? AND event GLOB 'person.*'")
    .run(now - logSeconds);
}

interface Invitation {
  readonly orgId: string;
  readonly username: string | null;
  readonly role: Role;
  readonly userId: string | null;
}

/** Who acts: an admin, or whoever has the command line. */
interface Actor {
  readonly orgId: string;
  readonly userId: string | null;
}

/** What a change needs to find, and what it does. */
const changes: Record<
  PersonChange['change'],
  { from: readonly PersonState[]; event: PeopleEvent; set: string }
> = {
  suspend: { from: ['active'], event: 'person.suspended', set: "status = 'suspended'" },
  reinstate: {
    from: ['suspended', 'removed'],
    event: 'person.reinstated',
    set: "status = 'active', removed_at = NULL",
  },
  remove: {
    from: ['active', 'suspended'],
    event: 'person.removed',
    set: "status = 'removed', removed_at = :now",
  },
  make_admin: { from: ['active'], event: 'person.made_admin', set: "role = 'admin'" },
  make_member: { from: ['active'], event: 'person.made_member', set: "role = 'member'" },
};

const invitationGone = () =>
  new ApiError(
    410,
    'invitation_gone',
    'This link was used already, has expired or was withdrawn. Ask for a new one.',
  );
const usernameTaken = () =>
  new ApiError(409, 'username_taken', 'Someone here has this username. Choose another.');
const notFound = () => new ApiError(404, 'not_found', 'There is no such person here.');

export class People {
  readonly #deps: Required<Pick<AppDeps, 'config' | 'control' | 'tenants' | 'now'>>;

  constructor(deps: Required<Pick<AppDeps, 'config' | 'control' | 'tenants' | 'now'>>) {
    this.#deps = deps;
  }

  list(adminId: string): PeopleAnswer {
    return this.#asAdmin(adminId, ({ orgId }) => {
      const { control } = this.#deps;
      const bytes = this.#bytesBySpace(orgId);
      const people = control
        .query<
          {
            id: string;
            username: string;
            role: Role;
            state: PersonState;
            since: number;
            removedAt: number | null;
            spaceId: string;
            limit: number | null;
          },
          [string]
        >(
          `SELECT users.id, username, role, status AS state, created_at AS since,
             removed_at AS removedAt, spaces.id AS spaceId, limit_bytes AS "limit"
           FROM users JOIN spaces ON spaces.owner_user_id = users.id
           WHERE users.org_id = ? ORDER BY username`,
        )
        .all(orgId)
        .map(({ removedAt, spaceId, ...person }) => ({
          ...person,
          you: person.id === adminId,
          bytes: bytes.get(spaceId) ?? 0,
          ...(removedAt !== null && { deletedFrom: removedAt + graceSeconds }),
        }));
      const invitations = control
        .query<
          {
            id: string;
            username: string | null;
            role: Role;
            renews: number;
            expiresAt: number;
          },
          [string, number]
        >(
          `SELECT invitations.id, coalesce(users.username, invitations.username) AS username,
             invitations.role, user_id IS NOT NULL AS renews, expires_at AS expiresAt
           FROM invitations LEFT JOIN users ON users.id = user_id
           WHERE invitations.org_id = ? AND expires_at > ?
           ORDER BY invitations.created_at DESC, invitations.id`,
        )
        .all(orgId, this.#seconds())
        .map(({ username, renews, ...rest }) => ({
          ...rest,
          renews: renews === 1,
          ...(username !== null && { username }),
        }));
      const log = control
        .query<PeopleAnswer['log'][number], [string, number]>(
          `SELECT at, event, actors.username AS actor, subjects.username AS subject
           FROM audit_log
           LEFT JOIN users AS actors ON actors.id = actor_user_id
           LEFT JOIN users AS subjects ON subjects.id = subject_user_id
           WHERE audit_log.org_id = ? AND event GLOB 'person.*'
           ORDER BY at DESC, audit_log.rowid DESC LIMIT ?`,
        )
        .all(orgId, logLength);
      return { people, invitations, log, defaultLimit: this.#deps.config.spaceLimitBytes ?? null };
    });
  }

  invite(adminId: string, { username, role, days }: Omit<NewInvitation, 'proof'>): InvitationLink {
    // An empty field is no suggestion.
    const suggested = username?.trim() ? normaliseUsername(username) : null;
    return this.#asAdmin(adminId, (admin) => {
      if (suggested !== null && this.#isTaken(suggested)) throw usernameTaken();
      this.#log(admin, 'person.invited', null);
      return this.#addInvitation(admin, { username: suggested, role, userId: null }, days);
    });
  }

  withdraw(adminId: string, id: string): void {
    this.#asAdmin(adminId, (admin) => {
      const gone = this.#deps.control
        .query<{ userId: string | null }, [string, string]>(
          'DELETE FROM invitations WHERE id = ? AND org_id = ? RETURNING user_id AS userId',
        )
        .get(id, admin.orgId);
      // Used in the meantime, say. The page shows how it is now.
      if (gone) this.#log(admin, 'person.uninvited', gone.userId);
    });
  }

  change(adminId: string, id: string, change: PersonChange['change']): void {
    this.#asAdmin(adminId, (admin) => {
      const person = this.#other(admin, id);
      const { from, event, set } = changes[change];
      if (!from.includes(person.state)) {
        throw new ApiError(
          409,
          'person_changed',
          'This account has changed since the page was opened. Look at it again.',
        );
      }
      const { control } = this.#deps;
      const named = set.includes(':now') ? { ':now': this.#seconds() } : {};
      control.query(`UPDATE users SET ${set} WHERE id = :id`).run({ ':id': id, ...named });
      if (change === 'suspend') this.#endAccesses(id);
      // Whoever may not be here, or not as an admin, must not come back by a link of their own.
      if (change !== 'reinstate' && change !== 'make_admin') {
        control.query('DELETE FROM invitations WHERE user_id = ? OR created_by = ?').run(id, id);
      }
      this.#log(admin, event, id);
    });
  }

  /** How much someone may store, the admin's own account included. Null: what the server allows everybody. */
  limit(adminId: string, id: string, bytes: number | null): void {
    this.#asAdmin(adminId, (admin) => {
      const { changes: found } = this.#deps.control
        .query('UPDATE users SET limit_bytes = ? WHERE id = ? AND org_id = ?')
        .run(bytes, id, admin.orgId);
      if (found === 0) throw notFound();
      this.#log(admin, 'person.limited', id);
    });
  }

  /** A link with which the person sets a new password. */
  renew(adminId: string, id: string): InvitationLink {
    return this.#asAdmin(adminId, (admin) => this.#renew(admin, this.#other(admin, id)));
  }

  /** The same from the command line, for whoever is locked out. */
  renewByName(raw: string): InvitationLink {
    const username = normaliseUsername(raw);
    return this.#deps.control
      .transaction(() => {
        const person = this.#deps.control
          .query<{ id: string; orgId: string; role: Role; state: PersonState }, [string]>(
            'SELECT id, org_id AS orgId, role, status AS state FROM users WHERE username = ?',
          )
          .get(username);
        if (!person) throw notFound();
        return this.#renew({ orgId: person.orgId, userId: null }, person);
      })
      .immediate();
  }

  /** What the link is for. One answer for every link that is no good, whatever the reason. */
  look(secret: string): JoinDetails & { readonly userId: string | null } {
    const { username, userId } = this.#find(secret);
    if (userId === null) return { renews: false, userId, ...(username !== null && { username }) };
    const person = this.#deps.control
      .query<{ username: string }, [string]>('SELECT username FROM users WHERE id = ?')
      .get(userId);
    return { renews: true, userId, ...person };
  }

  /** Refuses a username at once that would be refused at the end. */
  checkNew(raw: string): string {
    const username = normaliseUsername(raw);
    if (this.#isTaken(username)) throw usernameTaken();
    return username;
  }

  /**
   * Uses the link up and returns the token of the new session. All or nothing, and immediate: of two people with one
   * link, or two with one username, the second is refused.
   */
  join(secret: string, person: { userId: string; username: string; record: string }): string {
    const { control, now } = this.#deps;
    const { userId, record } = person;
    const seconds = this.#seconds();
    return control
      .transaction(() => {
        const { orgId, role, userId: renewed } = this.#find(secret);
        const actor = { orgId, userId };
        if (renewed === null) {
          if (this.#isTaken(person.username)) throw usernameTaken();
          addPerson(control, { ...person, id: userId, orgId, role, seconds });
          this.#log(actor, 'person.joined', userId);
        } else {
          // The link knows whose it is; the dialogue was bound to the same person at its start.
          if (renewed !== userId) throw invitationGone();
          control.query('UPDATE users SET opaque_record = ? WHERE id = ?').run(record, userId);
          // Nobody knows who had the old password, and what they let in with it.
          this.#endAccesses(userId);
          control.query('DELETE FROM invitations WHERE created_by = ?').run(userId);
          this.#log(actor, 'person.link_used', userId);
        }
        control.query('DELETE FROM invitations WHERE secret_hash = ?').run(hash(secret));
        return createSession(control, userId, now);
      })
      .immediate();
  }

  /**
   * Every sign-in and every app, and for good: after a suspension the apps on the person's own devices have noticed and
   * given up, and only somebody who has kept a token elsewhere would go on. What the apps may reach goes with them, as
   * when they are removed one by one.
   */
  #endAccesses(userId: string): void {
    const { control } = this.#deps;
    endSessions(control, userId);
    control
      .query('UPDATE grants SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(this.#seconds(), userId);
    control.query('DELETE FROM proxy_targets WHERE user_id = ?').run(userId);
  }

  #find(secret: string): Invitation {
    const found = this.#deps.control
      .query<Invitation, [Uint8Array, number]>(
        `SELECT org_id AS orgId, username, role, user_id AS userId FROM invitations
         WHERE secret_hash = ? AND expires_at > ?`,
      )
      .get(hash(secret), this.#seconds());
    // Without a group nobody new comes in, also with a link from the time when there was one.
    if (!found || (found.userId === null && !this.#deps.config.group)) throw invitationGone();
    return found;
  }

  #renew(actor: Actor, { id, role, state }: { id: string; role: Role; state: PersonState }) {
    if (state === 'suspended') {
      throw new ApiError(
        409,
        'person_suspended',
        'This person is suspended. Reinstate them first.',
      );
    }
    this.#deps.control.query('DELETE FROM invitations WHERE user_id = ?').run(id);
    this.#log(actor, 'person.link_made', id);
    return this.#addInvitation(actor, { username: null, role, userId: id }, 1);
  }

  #addInvitation(
    { orgId, userId: createdBy }: Actor,
    { username, role, userId }: Omit<Invitation, 'orgId'>,
    days: number,
  ): InvitationLink {
    const { control, config } = this.#deps;
    const secret = newSecret();
    const seconds = this.#seconds();
    const expiresAt = seconds + days * daySeconds;
    control
      .query(
        `INSERT INTO invitations
           (id, org_id, secret_hash, username, role, user_id, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(newId(), orgId, hash(secret), username, role, userId, createdBy, seconds, expiresAt);
    // Behind the #, where browsers keep it to themselves: no server and no log sees it by the way.
    return { link: `${config.publicUrl.origin}/join#${secret}`, expiresAt };
  }

  /**
   * Runs `work` if the person is an admin at this very moment. As nobody can change their own account, whoever acts is
   * an admin afterwards, too: there is always one, however many act at once.
   */
  #asAdmin<T>(userId: string, work: (admin: { orgId: string; userId: string }) => T): T {
    return this.#deps.control
      .transaction(() => {
        const admin = this.#deps.control
          .query<{ orgId: string }, [string]>(
            `SELECT org_id AS orgId FROM users
             WHERE id = ? AND role = 'admin' AND status = 'active'`,
          )
          .get(userId);
        if (!admin) throw new ApiError(403, 'not_admin', 'Only an admin can do this.');
        return work({ orgId: admin.orgId, userId });
      })
      .immediate();
  }

  /** Someone else in the admin's own organisation. */
  #other(admin: Actor, id: string) {
    if (id === admin.userId) {
      throw new ApiError(
        409,
        'yourself',
        'You cannot change your own account here. Another admin can.',
      );
    }
    const person = this.#deps.control
      .query<{ id: string; role: Role; state: PersonState }, [string, string]>(
        'SELECT id, role, status AS state FROM users WHERE id = ? AND org_id = ?',
      )
      .get(id, admin.orgId);
    if (!person) throw notFound();
    return person;
  }

  #isTaken(username: string): boolean {
    const { control } = this.#deps;
    return control.query('SELECT 1 FROM users WHERE username = ?').get(username) !== null;
  }

  #bytesBySpace(orgId: string): Map<string, number> {
    const rows = this.#deps.tenants.use(orgId, (db) =>
      db
        .query<{ space: string; bytes: number }, []>(
          'SELECT space, sum(bytes) AS bytes FROM usage GROUP BY space',
        )
        .all(),
    );
    return new Map(rows.map(({ space, bytes }) => [space, bytes]));
  }

  #log({ orgId, userId }: Actor, event: PeopleEvent, subject: string | null): void {
    this.#deps.control
      .query(
        `INSERT INTO audit_log (id, at, org_id, actor_user_id, event, subject_user_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(newId(), this.#seconds(), orgId, userId, event, subject);
  }

  #seconds(): number {
    return Math.floor(this.#deps.now() / 1000);
  }
}
