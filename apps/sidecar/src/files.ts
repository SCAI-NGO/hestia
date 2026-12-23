// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path';

/** What compile.ts has put into the single file: by its place among the built pages, where it lies in there. */
export const inside = new Map<string, string>();

/** One of the built pages' files, or null. */
export async function pageFile(folder: string, path: string): Promise<Blob | null> {
  if (inside.size > 0) {
    const place = inside.get(path);
    return place === undefined ? null : Bun.file(place);
  }
  const file = Bun.file(join(folder, path));
  return (await file.exists()) ? file : null;
}
