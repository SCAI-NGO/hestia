// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { anyTarget, isServiceClass } from 'hestia-protocol';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import * as v from 'valibot';
import { Attempts } from './attempts.ts';
import { headerName, headerValue } from './config.ts';
import { pageFile } from './files.ts';
import { EnrolError, type Usage } from './line.ts';
import { addLink, approveTarget, connect, endTarget, nameOf, Refused } from './links.ts';
import { type Setup, securityNotes } from './notes.ts';
import { probe } from './probe.ts';
import { type ServiceEntry, serviceAddress } from './services.ts';
import { Locked, type Store } from './store.ts';
import * as wire from './wire.ts';

/** How a request came in, which only the listening server knows. */
export interface Way {
  secure: boolean;
  address: string;
}

export interface PagesOptions {
  store: Store;
  line: { readonly state: wire.LineState; usageOf(link: string): Usage | undefined };
  fingerprint: () => string;
  setup: Setup;
  /** The built pages. */
  folder: string;
}

const headers = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  // No Strict-Transport-Security: at `localhost` it would lock out every other program without HTTPS.
};
/** In milliseconds, since the last visit. */
const sessionLasts = 12 * 60 * 60_000;
const statusOf: Record<string, 401 | 403 | 404 | 409 | 429> = {
  not_signed_in: 401,
  password_wrong: 403,
  setup_code_wrong: 403,
  wrong_origin: 403,
  use_https: 403,
  not_found: 404,
  already_set_up: 409,
  has_home: 409,
  no_home: 409,
  fixed: 409,
  too_many: 429,
};
// None that look alike.
const letters = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const plainCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');
const sha256 = (text: string) => createHash('sha256').update(text).digest();
/** Two secrets: browsers send the cookie to every port of a computer, and so to other programs there. */
const sessionKey = (c: Context<{ Bindings: Way }>, cookie: string, pass: string) =>
  `${c.env.secure ? 'https' : 'http'} ${sha256(`${cookie} ${pass}`).toString('hex')}`;
const sessionOf = (c: Context<{ Bindings: Way }>) =>
  sessionKey(c, getCookie(c, cookieOf(c.env)) ?? '', c.req.header(wire.passHeader) ?? '');
/** Two names, since a page without HTTPS cannot replace a cookie that came with it. */
const cookieOf = ({ secure }: Way) => (secure ? '__Host-hestia-home' : 'hestia-home');

/** The interface at home: the built pages, and the little API that only they use. */
export class Pages {
  readonly #options: PagesOptions;
  readonly #app: Hono<{ Bindings: Way }>;
  readonly #attempts = new Attempts();
  /** By the hash of what browser and page hold: when it ends. In memory only. */
  readonly #sessions = new Map<string, number>();
  #setupCode: string | null = null;

  constructor(options: PagesOptions) {
    this.#options = options;
    if (!options.store.hasPassword) {
      const code = Array.from({ length: 12 }, () => letters[randomInt(letters.length)]).join('');
      this.#setupCode = code.replace(/(.{4})(?=.)/g, '$1-');
    }
    this.#app = this.#routes();
  }

  /** For the log. Who can read it may choose the password. */
  get setupCode(): string | null {
    return this.#setupCode;
  }

  async fetch(request: Request, way: Way): Promise<Response> {
    return this.#app.fetch(request, way);
  }

  #routes() {
    const app = new Hono<{ Bindings: Way }>();
    app.use(async (c, next) => {
      await next();
      for (const [name, value] of Object.entries(headers)) c.header(name, value);
      if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
    });
    app.onError((error, c) => answerTo(error, c));
    app.notFound((c) => answerTo(new Refused('not_found', 'There is nothing here.'), c));
    app.use((c, next) => {
      const host = c.req.header('Host') ?? '';
      if (!c.env.secure && !this.#options.setup.plainHttp && !isThisComputer(host)) {
        throw new Refused(
          'use_https',
          'From another computer, open this with https:// and port 7443.',
        );
      }
      // Browsers name the origin on every POST, so a missing one is refused too.
      if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !isFrom(c, host)) {
        throw new Refused('wrong_origin', 'Open these pages yourself to change something.');
      }
      return next();
    });
    this.#open(app);
    // Everything below is for the person alone.
    app.use('/api/*', (c, next) => {
      if (!this.#isSignedIn(c)) throw new Refused('not_signed_in', 'Sign in first.');
      return next();
    });
    this.#home(app);
    this.#services(app);
    this.#links(app);
    this.#security(app);
    this.#files(app);
    return app;
  }

  #open(app: Hono<{ Bindings: Way }>) {
    const { store } = this.#options;
    app.get('/api/state', (c) => {
      const state: wire.State = {
        needsSetup: !store.hasPassword,
        signedIn: this.#isSignedIn(c),
        locked: store.locked,
      };
      return c.json(state);
    });
    app.post('/api/setup', async (c) => {
      const { code, password } = await body(c, wire.SetUp);
      return this.#attempts.of(c.env.address, async (failed) => {
        if (!this.#setupCode) {
          throw new Refused('already_set_up', 'There is a password already. Sign in with it.');
        }
        if (!timingSafeEqual(sha256(plainCode(code)), sha256(plainCode(this.#setupCode)))) {
          failed();
          throw new Refused('setup_code_wrong', 'This is not the current setup code.');
        }
        await this.#choose(password);
        this.#setupCode = null;
        return this.#signIn(c);
      });
    });
    app.post('/api/sign-in', async (c) => {
      const { password } = await body(c, wire.SignIn);
      await this.#check(c, () => store.unlock(password));
      return this.#signIn(c);
    });
    app.post('/api/sign-out', (c) => {
      this.#sessions.delete(sessionOf(c));
      deleteCookie(c, cookieOf(c.env), { path: '/', secure: c.env.secure });
      return c.body(null, 204);
    });
  }

  #home(app: Hono<{ Bindings: Way }>) {
    const { store, line, setup, fingerprint } = this.#options;
    app.get('/api/overview', (c) => {
      const { home, services, links } = store.content;
      const overview: wire.Overview = {
        home: home && { name: home.name, server: home.server },
        line: line.state,
        services: services.map(({ header, ...service }) => ({
          ...service,
          ...(header && { header: header.name }),
        })),
        servicesAreFixed: store.servicesAreFixed,
        links: links.map(({ id, name, services, targets }) => {
          const usage = line.usageOf(id);
          return {
            id,
            name,
            services,
            any: targets.some(({ origin }) => origin === anyTarget),
            // What waits comes first.
            targets: targets
              .filter(({ origin }) => origin !== anyTarget)
              .sort((a, b) => +a.approved - +b.approved || a.origin.localeCompare(b.origin)),
            ...(usage && { usage }),
          };
        }),
        notes: securityNotes(store, setup),
        asksAfterRestart: store.asksAfterRestart,
        fingerprint: fingerprint(),
        inContainer: setup.inContainer,
      };
      return c.json(overview);
    });
    app.post('/api/home', async (c) => {
      await connect(store, (await body(c, wire.Connect)).code);
      return c.body(null, 204);
    });
    app.post('/api/home/end', (c) => {
      store.update({ home: null, links: [] });
      return c.body(null, 204);
    });
  }

  #services(app: Hono<{ Bindings: Way }>) {
    const { store, setup } = this.#options;
    const changeable = () => {
      if (!store.servicesAreFixed) return;
      throw new Refused(
        'fixed',
        'The services come from the configuration file. Change them there.',
      );
    };
    app.post('/api/services', async (c) => {
      const sent = await body(c, wire.SaveService);
      changeable();
      const { services } = store.content;
      const before = services.find(({ id }) => id === sent.id);
      if (sent.id !== undefined && !before) throw missing();
      const others = services.filter((service) => service !== before);
      const service = checked(sent, before, others);
      store.update({
        services: before
          ? services.map((other) => (other === before ? service : other))
          : [...services, service],
      });
      return c.body(null, 204);
    });
    app.post('/api/services/end', async (c) => {
      const { id } = await body(c, wire.Ref);
      changeable();
      const { services, links } = store.content;
      if (!services.some((service) => service.id === id)) throw missing();
      store.update({
        services: services.filter((service) => service.id !== id),
        links: links.map((link) => ({
          ...link,
          services: link.services.filter((service) => service !== id),
        })),
      });
      return c.body(null, 204);
    });
    app.post('/api/services/test', async (c) => {
      const { id } = await body(c, wire.Ref);
      const service = store.content.services.find((service) => service.id === id);
      if (!service) throw missing();
      return c.json(await probe(service, setup));
    });
  }

  #links(app: Hono<{ Bindings: Way }>) {
    const { store } = this.#options;
    app.post('/api/links', async (c) => {
      const { name, services } = await body(c, wire.NewLink);
      const answer: wire.NewLinkCode = { code: addLink(store, name, services) };
      return c.json(answer);
    });
    app.post('/api/links/services', async (c) => {
      const { id, services } = await body(c, wire.LinkServices);
      const { links, services: known } = store.content;
      if (!links.some((link) => link.id === id)) throw missing();
      const chosen = known.map((service) => service.id).filter((id) => services.includes(id));
      store.update({
        links: links.map((link) => (link.id === id ? { ...link, services: chosen } : link)),
      });
      return c.body(null, 204);
    });
    for (const [path, act] of [
      ['approve', approveTarget],
      ['end', endTarget],
    ] as const) {
      app.post(`/api/links/targets/${path}`, async (c) => {
        const { id, origin } = await body(c, wire.LinkTarget);
        act(store, id, origin);
        return c.body(null, 204);
      });
    }
    app.post('/api/links/end', async (c) => {
      const { id } = await body(c, wire.Ref);
      const { links } = store.content;
      if (!links.some((link) => link.id === id)) throw missing();
      store.update({ links: links.filter((link) => link.id !== id) });
      return c.body(null, 204);
    });
  }

  #security(app: Hono<{ Bindings: Way }>) {
    const { store } = this.#options;
    app.post('/api/restart', async (c) => {
      const { password, on } = await body(c, wire.AskAfterRestart);
      await this.#check(c, () => store.askAfterRestart(password, on));
      return c.body(null, 204);
    });
    app.post('/api/password', async (c) => {
      const { password, newPassword } = await body(c, wire.NewPassword);
      await this.#check(c, () => store.isPassword(password));
      await this.#choose(newPassword);
      this.#sessions.clear();
      return this.#signIn(c);
    });
  }

  #files(app: Hono<{ Bindings: Way }>) {
    const { folder } = this.#options;
    for (const path of ['/', '/security']) {
      app.get(path, async (c) => {
        const page = await pageFile(folder, 'index.html');
        if (!page) return c.text('The pages have not been built.', 503);
        return c.html(await page.text());
      });
    }
    app.get('/assets/:name', async (c) => {
      const name = c.req.param('name');
      // One plain file name, decoded already: no separator, no leading dot, so it stays in the folder.
      const file = /^[\w-][\w.-]*$/.test(name) ? await pageFile(folder, `assets/${name}`) : null;
      if (!file) return c.notFound();
      // The name carries a hash of the content, so it never changes.
      c.header('Cache-Control', 'public, max-age=31536000, immutable');
      c.header('Content-Type', file.type);
      return c.body(file.stream());
    });
  }

  /** Tries a password, and counts it if it is wrong. */
  #check(c: Context<{ Bindings: Way }>, isRight: () => Promise<boolean>): Promise<void> {
    return this.#attempts.of(c.env.address, async (failed) => {
      if (await isRight()) return;
      failed();
      throw new Refused('password_wrong', 'This is not the password.');
    });
  }

  async #choose(password: string): Promise<void> {
    if ([...password].length < wire.shortestPassword) {
      throw new Refused(
        'password_short',
        `Use at least ${wire.shortestPassword} characters. A few random words are easy to remember.`,
      );
    }
    await this.#options.store.setPassword(password);
  }

  #signIn(c: Context<{ Bindings: Way }>): Response {
    const secret = randomBytes(32).toString('base64url');
    const answer: wire.SignedIn = { pass: randomBytes(32).toString('base64url') };
    const now = Date.now();
    for (const [key, ends] of this.#sessions) if (ends < now) this.#sessions.delete(key);
    this.#sessions.set(sessionKey(c, secret, answer.pass), now + sessionLasts);
    // Without an end: the browser forgets it when it closes.
    setCookie(c, cookieOf(c.env), secret, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      secure: c.env.secure,
    });
    return c.json(answer);
  }

  #isSignedIn(c: Context<{ Bindings: Way }>): boolean {
    const key = sessionOf(c);
    if ((this.#sessions.get(key) ?? 0) < Date.now()) return false;
    this.#sessions.set(key, Date.now() + sessionLasts);
    return true;
  }
}

/** Whatever the port: an SSH tunnel ends at another one. A name that leads here from elsewhere is not enough. */
const isThisComputer = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);

function isFrom(c: Context, host: string): boolean {
  const origin = c.req.header('Origin') ?? '';
  return URL.canParse(origin) && new URL(origin).host === host.toLowerCase();
}

const missing = () => new Refused('not_found', 'It is not there any more. Reload the page.');

function checked(
  { id, name, address: typed, classes, header }: wire.SaveService,
  before: ServiceEntry | undefined,
  others: readonly ServiceEntry[],
): ServiceEntry {
  const address = serviceAddress(typed);
  if (!address) {
    throw new Refused(
      'bad_address',
      'Enter the whole address, such as http://192.168.1.5:11434, without a user name or a question mark.',
    );
  }
  if (!classes.every(isServiceClass)) {
    throw new Refused('bad_class', 'A kind of your own begins with x::, such as x::weather.');
  }
  const service: ServiceEntry = {
    id: id ?? randomBytes(16).toString('base64url'),
    name: nameOf(name, others),
    address,
    classes,
  };
  if (!header) return service;
  // Not for another address: whoever sits at these pages could have the key sent to themselves.
  const value = header.value ?? (before?.address === address ? before.header?.value : undefined);
  if (value === undefined || !headerName.test(header.name) || !headerValue.test(value)) {
    throw new Refused(
      'bad_header',
      'Enter the header name and the key, in plain letters, digits and signs. After a new address the key has to be entered again.',
    );
  }
  return { ...service, header: { name: header.name, value } };
}

async function body<const S extends v.GenericSchema>(c: Context, schema: S) {
  const sent = v.safeParse(schema, await c.req.json().catch(() => undefined));
  if (!sent.success) throw new Refused('bad_request', 'The page sent something unexpected.');
  return sent.output;
}

function answerTo(error: Error, c: Context): Response {
  const told =
    error instanceof Refused
      ? error
      : error instanceof EnrolError
        ? new Refused('code_refused', error.message)
        : error instanceof Locked
          ? new Refused('not_signed_in', error.message)
          : null;
  if (!told) {
    console.error(error);
    return c.json({ error: { code: 'internal', message: 'Something went wrong.' } }, 500);
  }
  return c.json({ error: { code: told.code, message: told.message } }, statusOf[told.code] ?? 400);
}
