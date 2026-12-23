// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path';
import { type Context, Hono } from 'hono';
import type { AppEnv } from '../app.ts';

/** Hestia's own pages as `pnpm build` leaves them in `folder`: one document that shows the page its address names. */
export function pages(folder: string): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  const page = async (c: Context) => {
    // Never kept: it names the current build's files, and after signing out Back must not show who was signed in.
    c.header('Cache-Control', 'no-store');
    // Looked up each time, so that a build made while the server runs is there at once.
    const file = Bun.file(join(folder, 'index.html'));
    if (!(await file.exists())) {
      return c.text('The pages have not been built. The API works without them.', 503);
    }
    return c.html(await file.text());
  };
  for (const path of ['/', '/setup', '/sign-in', '/join', '/people', '/oauth/authorize'])
    app.get(path, page);

  app.get('/assets/:name', async (c) => {
    const name = c.req.param('name');
    // One plain file name, decoded already: no separator, no leading dot, so it stays in the folder.
    if (!/^[\w-][\w.-]*$/.test(name)) return c.notFound();
    const file = Bun.file(join(folder, 'assets', name));
    if (!(await file.exists())) return c.notFound();
    // The name carries a hash of the content, so it never changes.
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('Content-Type', file.type);
    return c.body(file.stream());
  });
  return app;
}
