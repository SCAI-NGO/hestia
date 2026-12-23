// SPDX-License-Identifier: AGPL-3.0-only
const units = ['bytes', 'KB', 'MB', 'GB', 'TB'];

/** A size as people say it. */
export function amountOf(bytes: number): string {
  const step = Math.min(units.length - 1, Math.floor(Math.log10(Math.max(bytes, 1)) / 3));
  const amount = bytes / 1000 ** step;
  return `${amount.toFixed(step > 0 && amount < 10 ? 1 : 0)} ${units[step]}`;
}
