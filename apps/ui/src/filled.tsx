// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment, type ReactNode } from 'react';

/**
 * A translated text with something of its own in it: `<name/>` in the text becomes the part of that name. What the parts
 * hold is never read as text, so a name somebody chose cannot bring in anything.
 */
export function Filled({ text, parts }: { text: string; parts: Record<string, ReactNode> }) {
  return text.split(/(<\w+\/>)/).map((piece, n) => {
    const name = /^<(\w+)\/>$/.exec(piece)?.[1];
    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text never change places
    return <Fragment key={n}>{name ? parts[name] : piece}</Fragment>;
  });
}
