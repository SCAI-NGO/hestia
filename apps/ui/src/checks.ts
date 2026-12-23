// SPDX-License-Identifier: AGPL-3.0-only

// For the pages' tests: that every language says everything, and that no words are written past the translations.
// After Kumbukumbu's web/src/i18n/i18n.test.ts and untranslated.test.ts.

function flat(tree: object, before = ''): Map<string, string> {
  return new Map(
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === 'string' ? [[before + key, value]] : [...flat(value, `${before}${key}.`)],
    ),
  );
}

const plural = /_(zero|one|two|few|many|other)$/;
/** What a text is filled with. A plural may say the number in words. */
const filledWith = (text: string) =>
  [...text.matchAll(/\{\{\w+\}\}|<\w+\/>/g)]
    .map(([part]) => part)
    .filter((part) => part !== '{{count}}')
    .sort()
    .join(' ');

/** What a translation lacks, or says that English does not. Nothing, if it is complete. */
export function gapsIn(english: object, translation: object, locale: string): string[] {
  const source = flat(english);
  const said = flat(translation);
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  const base = (key: string) => key.replace(plural, '');
  // A key such as `too_many` only looks like a plural: those come with an `_other`.
  const plurals = new Set([...source.keys()].filter((key) => key.endsWith('_other')).map(base));
  const isPlural = (key: string) => plurals.has(base(key));
  const needed = [
    ...[...source.keys()].filter((key) => !isPlural(key)),
    ...[...plurals].flatMap((key) => forms.map((form) => `${key}_${form}`)),
  ];
  return [
    ...needed.filter((key) => !said.get(key)?.trim()).map((key) => `${key} is missing`),
    ...[...said]
      .filter(([key]) => !source.has(key) && !isPlural(key))
      .map(([key]) => `${key} is unknown`),
    ...[...said]
      .filter(([key, text]) => {
        const original = source.get(key) ?? source.get(`${base(key)}_other`);
        return original !== undefined && filledWith(text) !== filledWith(original);
      })
      .map(([key]) => `${key} is filled differently`),
  ];
}

interface Node {
  readonly type: string;
  readonly [key: string]: unknown;
}
const isNode = (value: unknown): value is Node =>
  typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';

/** What people read or hear of an element, apart from what stands in it. */
const readable = ['aria-label', 'title', 'placeholder', 'alt', 'label', 'hint', 'submit'];

/** Words written straight into a page. `parse` is Vite's `parseAst`. */
export function wordsIn(code: string, parse: (code: string, options: object) => unknown): string[] {
  const found: string[] = [];
  const visit = (node: Node) => {
    if (node.type === 'JSXText' && /\p{L}{2}/u.test(String(node.value))) {
      found.push(String(node.value).trim());
    }
    if (node.type === 'JSXAttribute') {
      const { name } = node.name as { name: string };
      const value = node.value as Node | null;
      // A code or an identifier is the same in every language.
      const text = value?.type === 'Literal' ? String(value.value).replace(/^\S+:\S+$/, '') : '';
      if (readable.includes(name) && /\p{L}{2}/u.test(text)) found.push(text);
    }
    for (const child of Object.values(node).flat()) if (isNode(child)) visit(child);
  };
  visit(parse(code, { lang: 'tsx' }) as Node);
  return found;
}
