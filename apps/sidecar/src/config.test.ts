// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readConfig } from './config.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'sidecar-'));
});
afterEach(() => rmSync(folder, { recursive: true }));
const read = (text: string) => {
  writeFileSync(join(folder, 'sidecar.yaml'), text);
  return readConfig(join(folder, 'sidecar.yaml'));
};

test('reads services, and keeps their IDs from one start to the next', () => {
  writeFileSync(join(folder, 'key'), 'Bearer from-a-file\n');
  const text = `
services:
  - name: Ollama
    address: http://host.docker.internal:11434/
    class: llm::ollama
  - name: Tools
    address: https://nas.local/mcp
    class: [x::my-tools]
    header:
      name: Authorization
      value_file: ${folder}/key
`;
  const services = read(text);
  expect(services).toMatchObject([
    { name: 'Ollama', address: 'http://host.docker.internal:11434', classes: ['llm::ollama'] },
    {
      name: 'Tools',
      address: 'https://nas.local/mcp',
      classes: ['x::my-tools'],
      header: { name: 'Authorization', value: 'Bearer from-a-file' },
    },
  ]);
  expect(read(text)).toEqual(services);
  expect(services[0]?.id).not.toBe(services[1]?.id);
});

const one = (rest: string) => `services:\n  - name: A\n    ${rest}`;
test.each([
  ['services: [', 'cannot be read'],
  ['', 'missing or wrong'],
  [one('adress: http://h'), 'missing or wrong'],
  [one('address: http://169.254.169.254'), 'the address of "A"'],
  [one('address: http://h\n    class: llm::unheard-of'), '"llm::unheard-of" is no class'],
  [`${one('address: http://h')}\n  - name: A\n    address: http://i`, 'two services named "A"'],
  [one('address: http://h\n    header: { name: "X Y", value: s3cret }'), 'the header of "A"'],
])('%j is refused with a reason', (text, reason) => {
  let message = '';
  try {
    read(text);
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain(reason);
  expect(message).not.toContain('s3cret');
});
