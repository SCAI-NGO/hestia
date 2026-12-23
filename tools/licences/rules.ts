// SPDX-License-Identifier: AGPL-3.0-only

export type Licence = 'AGPL-3.0-only' | 'Apache-2.0';

const apacheFolders = ['packages/', 'examples/', 'spikes/'];

/** The licence a file must carry, by where it lives (docs/adr/0014). */
export function expectedLicence(path: string): Licence {
  return apacheFolders.some((folder) => path.startsWith(folder)) ? 'Apache-2.0' : 'AGPL-3.0-only';
}

/** Whether a file is source code, which carries an SPDX header. */
export function needsHeader(path: string): boolean {
  return /\.(?:[cm]?[jt]sx?|css|html|sh|rs)$/.test(path) || /(?:^|\/)Dockerfile$/.test(path);
}

/** Whether a package is Apache-2.0 and shipped or copied, so that its dependencies must fit. Spikes are neither. */
export function checksDependencies(folder: string): boolean {
  return folder.startsWith('packages/') || folder.startsWith('examples/');
}

/** The licence named in the first three lines, or null. */
export function headerLicence(text: string): string | null {
  const head = text.split('\n', 3).join('\n');
  return /SPDX-License-Identifier: ([\w.+-]+(?: (?:OR|AND) [\w.+-]+)*)/.exec(head)?.[1] ?? null;
}

const compatible = new Set([
  'Apache-2.0',
  'MIT',
  'ISC',
  '0BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'Unlicense',
  // Fonts only. They may be bundled with software under any licence and keep their own.
  'OFL-1.1',
]);

/**
 * Whether an Apache-2.0 package may ship with a dependency under `expression`. Of a choice (`OR`) one compatible
 * licence is enough; anything not plainly understood is refused, for a person to look at.
 */
export function isApacheCompatible(expression: string): boolean {
  return expression
    .replace(/^\((.*)\)$/, '$1')
    .split(' OR ')
    .some((licence) => compatible.has(licence));
}
