// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isServiceClass } from 'hestia-protocol';
import * as v from 'valibot';
import { type ServiceEntry, serviceAddress } from './services.ts';

/** What a header may hold: printable, so that no second one can hide in it. */
export const headerValue = /^[\t\x20-\x7e]{1,4096}$/;
export const headerName = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,100}$/;

const Header = v.union([
  v.strictObject({ name: v.string(), value: v.string() }),
  v.strictObject({ name: v.string(), value_file: v.string() }),
]);
const ConfigFile = v.strictObject({
  services: v.array(
    v.strictObject({
      name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(60)),
      address: v.string(),
      class: v.optional(v.union([v.string(), v.array(v.string())]), []),
      header: v.optional(Header),
    }),
  ),
});

/** The services of a configuration file. Throws with a message for whoever wrote it; it repeats no secret. */
export function readConfig(path: string): ServiceEntry[] {
  let parsed: unknown;
  try {
    parsed = Bun.YAML.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${path} cannot be read: ${(error as Error).message.split('\n')[0]}`);
  }
  const file = v.safeParse(ConfigFile, parsed);
  if (!file.success) {
    const [issue] = file.issues;
    throw new Error(`${path}: "${v.getDotPath(issue) ?? 'services'}" is missing or wrong`);
  }
  const names = new Set<string>();
  return file.output.services.map(({ name, address: written, class: kinds, header }) => {
    const address = serviceAddress(written);
    if (!address) throw new Error(`${path}: the address of "${name}" cannot be used`);
    if (names.has(name)) throw new Error(`${path}: there are two services named "${name}"`);
    names.add(name);
    const classes = [kinds].flat();
    const unknown = classes.find((id) => !isServiceClass(id));
    if (unknown) throw new Error(`${path}: "${unknown}" is no class; your own begin with x::`);
    // Links refer to it, and the file has no place for an ID.
    const id = createHash('sha256').update(name).digest('base64url').slice(0, 22);
    if (!header) return { id, name, address, classes };
    const value = 'value' in header ? header.value : readFileSync(header.value_file, 'utf8').trim();
    if (!headerName.test(header.name) || !headerValue.test(value)) {
      throw new Error(`${path}: the header of "${name}" cannot be sent`);
    }
    return { id, name, address, classes, header: { name: header.name, value } };
  });
}
