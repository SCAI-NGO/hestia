// SPDX-License-Identifier: AGPL-3.0-only

// Hestia's own numbers, read before and after a measurement: what the server spent, without the network between.
import { Problem } from './connection.ts';

interface Durations {
  readonly count: number;
  readonly sum: number;
  /** How many took at most as long as each bound, in seconds. */
  readonly below: ReadonlyMap<number, number>;
}

export interface Metrics {
  readonly text: string;
  /** By method, route and status, with spaces between. */
  readonly routes: ReadonlyMap<string, Durations>;
}

export interface ServerSide {
  readonly route: string;
  readonly count: number;
  readonly meanMs: number;
  /** An upper bound: Hestia counts in steps. Null if it is over the last one. */
  readonly p95BelowMs: number | null;
}

const row =
  /^hestia_http_request_duration_seconds_(bucket|sum|count)\{method="([^"]*)",route="([^"]*)",status="(\d+)"(?:,le="([^"]*)")?\} (\S+)$/gm;

export async function readMetrics(url: string): Promise<Metrics> {
  const answer = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
  const text = answer?.ok ? await answer.text() : '';
  if (!text.includes('hestia_build_info')) throw new Problem(`There are no metrics at ${url}`);
  return parseMetrics(text);
}

export function parseMetrics(text: string): Metrics {
  const routes = new Map<string, { count: number; sum: number; below: Map<number, number> }>();
  for (const [, kind, method, route, status, le, value] of text.matchAll(row)) {
    const key = `${method} ${route} ${status}`;
    const durations = routes.get(key) ?? { count: 0, sum: 0, below: new Map() };
    routes.set(key, durations);
    if (kind === 'count') durations.count = Number(value);
    else if (kind === 'sum') durations.sum = Number(value);
    else if (le !== '+Inf') durations.below.set(Number(le), Number(value));
  }
  return { text, routes };
}

/** What came between two readings, the most frequent first. Whatever else used the server is in it as well. */
export function between(before: Metrics, after: Metrics): ServerSide[] {
  const rows: ServerSide[] = [];
  for (const [route, now] of after.routes) {
    const then = before.routes.get(route);
    const count = now.count - (then?.count ?? 0);
    if (count <= 0) continue;
    const bound = [...now.below].find(
      ([le, below]) => below - (then?.below.get(le) ?? 0) >= count * 0.95,
    )?.[0];
    rows.push({
      route,
      count,
      meanMs: round(((now.sum - (then?.sum ?? 0)) / count) * 1000),
      p95BelowMs: bound === undefined ? null : round(bound * 1000),
    });
  }
  return rows.sort((a, b) => b.count - a.count);
}

export const round = (value: number) => Math.round(value * 100) / 100;
