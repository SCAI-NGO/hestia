// SPDX-License-Identifier: Apache-2.0

/**
 * How the browser stretches the password in OPAQUE. It is the library's default today, named here because a password
 * registered with one setting opens with no other: a new default in the library must not lock everybody out.
 */
export const keyStretching = 'memory-constrained';
