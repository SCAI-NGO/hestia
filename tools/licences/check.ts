// SPDX-License-Identifier: AGPL-3.0-only

// Fails when a source file lacks the SPDX header of its folder's licence, when a package lacks its licence file, or
// when an Apache-2.0 package depends on something it can't ship with (design section 15).
import { dirname, join } from 'node:path';
import { $ } from 'bun';
import {
  checksDependencies,
  expectedLicence,
  headerLicence,
  isApacheCompatible,
  needsHeader,
} from './rules.ts';

const root = join(import.meta.dir, '../..');
const listed = await $`git ls-files --cached --others --exclude-standard`.cwd(root).text();
const files = listed.split('\n').filter(Boolean);
const problems: string[] = [];

for (const path of files.filter(needsHeader)) {
  const file = Bun.file(join(root, path));
  if (!(await file.exists())) continue; // deleted, not committed yet
  const found = headerLicence(await file.text());
  const expected = expectedLicence(path);
  if (found !== expected) problems.push(`${path}: expected ${expected}, found ${found ?? 'none'}`);
}

const titles = {
  'AGPL-3.0-only': 'GNU AFFERO GENERAL PUBLIC LICENSE',
  'Apache-2.0': 'Apache License',
};

for (const path of files.filter((f) => /(?:^|\/)package\.json$/.test(f))) {
  const folder = dirname(path);
  const expected = expectedLicence(path);
  const manifest = await Bun.file(join(root, path)).json();
  if (manifest.license !== expected) problems.push(`${path}: "license" must be ${expected}`);

  const licence = Bun.file(join(root, folder, 'LICENSE'));
  const text = (await licence.exists()) ? await licence.text() : '';
  if (!text.includes(titles[expected]))
    problems.push(`${folder}/LICENSE: not the ${expected} text`);

  if (checksDependencies(folder)) {
    // By filter, not by folder: run inside a package, pnpm lists the whole workspace.
    const out = await $`pnpm --filter ${manifest.name} licenses list --prod --json`
      .cwd(root)
      .nothrow()
      .quiet();
    const json = out.stdout.toString().trim();
    // Without dependencies pnpm says so in words instead of JSON.
    if (json.startsWith('{')) {
      const byLicence: Record<string, { name: string }[]> = JSON.parse(json);
      for (const [found, dependencies] of Object.entries(byLicence)) {
        if (isApacheCompatible(found)) continue;
        for (const { name } of dependencies) problems.push(`${folder}: ${name} is under ${found}`);
      }
    } else if (!json.startsWith('No licenses')) {
      problems.push(
        `${folder}: pnpm could not list the dependencies' licences: ${json}${out.stderr}`,
      );
    }
  }
}

if (problems.length > 0) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`Licences fine in ${files.length} files.`);
