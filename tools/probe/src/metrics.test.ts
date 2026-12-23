// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'bun:test';
import { summarise } from './bench.ts';
import { between, parseMetrics } from './metrics.ts';

const reading = (counts: readonly number[], sum: number) => {
  const name = 'hestia_http_request_duration_seconds';
  const labels = 'method="GET",route="/x/:id",status="200"';
  const [one, ten, all] = counts;
  return parseMetrics(
    [
      `# TYPE ${name} histogram`,
      `${name}_bucket{${labels},le="0.001"} ${one}`,
      `${name}_bucket{${labels},le="0.01"} ${ten}`,
      `${name}_bucket{${labels},le="+Inf"} ${all}`,
      `${name}_sum{${labels}} ${sum}`,
      `${name}_count{${labels}} ${all}`,
      '',
    ].join('\n'),
  );
};

test('shows only what came between two readings', () => {
  const rows = between(reading([100, 100, 100], 0.05), reading([110, 199, 200], 0.55));
  expect(rows).toEqual([{ route: 'GET /x/:id 200', count: 100, meanMs: 5, p95BelowMs: 10 }]);
});

test('a route nobody used in between is left out', () => {
  expect(between(reading([5, 5, 5], 0.01), reading([5, 5, 5], 0.01))).toEqual([]);
});

test('says so when the slow ones are beyond the last step', () => {
  const [row] = between(parseMetrics(''), reading([0, 50, 100], 900));
  expect(row?.p95BelowMs).toBeNull();
});

test('percentiles are times that were measured', () => {
  const times = Array.from({ length: 100 }, (_, i) => 100 - i);
  expect(summarise(times, 2000)).toEqual({
    count: 100,
    perSecond: 50,
    p50Ms: 50,
    p95Ms: 95,
    p99Ms: 99,
    maxMs: 100,
  });
  expect(summarise([7], 1000)).toMatchObject({ p50Ms: 7, p95Ms: 7, maxMs: 7 });
});
