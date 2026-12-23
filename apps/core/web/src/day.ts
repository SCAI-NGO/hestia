// SPDX-License-Identifier: AGPL-3.0-only

/** The day of a time in seconds since 1970, where the person is. */
export const dayOf = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString('en-GB', { dateStyle: 'medium' });
