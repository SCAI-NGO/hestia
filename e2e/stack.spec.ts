// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from '@playwright/test';
import { holds } from './stack.ts';

// "Never seen" is only worth something if the search would find it.
test('the search finds a text in every form it looks for', () => {
  const text = 'a synthetic text? ~~>';
  for (const encoding of ['utf8', 'utf16le'] as const) {
    // Something before and after it, at every place in base64's groups of three.
    for (const before of ['', '1', '12', '123']) {
      const content = Buffer.concat([
        Buffer.from(before),
        Buffer.from(text, encoding),
        Buffer.from('45'),
      ]);
      const forms = [
        content,
        ...(['base64', 'base64url', 'hex'] as const).map((form) =>
          Buffer.from(content.toString(form)),
        ),
        Buffer.from(content.toString('hex').toUpperCase()),
      ];
      for (const form of forms) expect(holds(form, text), `${form}`).toBe(true);
      for (const form of forms) expect(holds(form, 'another text')).toBe(false);
    }
  }
});
