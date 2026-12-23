// SPDX-License-Identifier: AGPL-3.0-only

// Written by hand: it is one histogram and a few numbers, and the usual library for it is no longer maintained.
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import type { AppDeps } from '../app.ts';

/** In seconds. A read takes about a millisecond, a write waits for the disk, and a full batch has megabytes to move. */
const bounds = [0.001, 0.0025, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

interface Answered {
  readonly method: string;
  readonly route: string;
  readonly status: number;
}

interface Series {
  readonly buckets: number[];
  count: number;
  sum: number;
}

/**
 * How the server is doing, in Prometheus' text format. Without organisations, people, apps or addresses: a route is
 * named as the code has it, so what a request asked for never gets in.
 */
export class Metrics {
  readonly #deps: Pick<AppDeps, 'config' | 'tenants' | 'signals'>;
  readonly #requests = new Map<string, Series>();
  readonly #startedAt = Date.now() / 1000 - process.uptime();
  #inFlight = 0;

  constructor(deps: Pick<AppDeps, 'config' | 'tenants' | 'signals'>) {
    this.#deps = deps;
  }

  /** Measures until the answer begins: of a download or the live signal, not how long it goes on. */
  readonly middleware: MiddlewareHandler = async (c, next) => {
    const start = performance.now();
    this.#inFlight++;
    try {
      await next();
    } finally {
      this.#inFlight--;
      // Middleware is there for all methods, an endpoint for one.
      const route = matchedRoutes(c).findLast(({ method }) => method !== 'ALL')?.path;
      // Anyone can invent methods and paths, and each would be kept for good.
      const answered = {
        method: route ? c.req.method : 'other',
        route: route ?? 'unmatched',
        status: c.res.status,
      };
      this.observe(answered, (performance.now() - start) / 1000);
    }
  };

  observe({ method, route, status }: Answered, seconds: number): void {
    const labels = `method="${method}",route="${route}",status="${status}"`;
    const series = this.#requests.get(labels) ?? { buckets: bounds.map(() => 0), count: 0, sum: 0 };
    this.#requests.set(labels, series);
    series.count++;
    series.sum += seconds;
    const bucket = bounds.findIndex((bound) => seconds <= bound);
    if (bucket >= 0) series.buckets[bucket] = (series.buckets[bucket] ?? 0) + 1;
  }

  /** For the listener of its own (main.ts), which stands apart from everything people and apps can reach. */
  answer(request: Request): Response {
    const { pathname } = new URL(request.url);
    if (request.method !== 'GET' || pathname !== '/metrics') {
      return new Response('Only GET /metrics is here.\n', { status: 404 });
    }
    return new Response(this.text(), {
      headers: { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' },
    });
  }

  text(): string {
    const { config, tenants, signals } = this.#deps;
    const { user, system } = process.cpuUsage();
    const single = (name: string, type: 'gauge' | 'counter', help: string, value: number) => [
      ...head(name, type, help),
      `${name} ${value}`,
    ];
    const version = config.version.replace(/["\\\n]/g, '_');
    return [
      ...head('hestia_build_info', 'gauge', 'Always 1. The label names the version.'),
      `hestia_build_info{version="${version}"} 1`,
      ...this.#durations(),
      ...single(
        'hestia_http_requests_in_flight',
        'gauge',
        'Requests without an answer yet.',
        this.#inFlight,
      ),
      ...single('hestia_event_streams', 'gauge', 'Open lines for the live signal.', signals.size),
      ...single(
        'hestia_open_databases',
        'gauge',
        'Open databases of organisations.',
        tenants.openCount,
      ),
      ...single(
        'process_start_time_seconds',
        'gauge',
        'Start, in seconds since 1970.',
        this.#startedAt,
      ),
      ...single(
        'process_cpu_seconds_total',
        'counter',
        'Processor time used.',
        (user + system) / 1e6,
      ),
      ...single(
        'process_resident_memory_bytes',
        'gauge',
        'Memory in use.',
        process.memoryUsage.rss(),
      ),
      '',
    ].join('\n');
  }

  #durations(): string[] {
    const name = 'hestia_http_request_duration_seconds';
    const lines = head(name, 'histogram', 'Time until an answer begins, in seconds.');
    for (const [labels, { buckets, count, sum }] of this.#requests) {
      let below = 0;
      bounds.forEach((bound, i) => {
        below += buckets[i] ?? 0;
        lines.push(`${name}_bucket{${labels},le="${bound}"} ${below}`);
      });
      lines.push(`${name}_bucket{${labels},le="+Inf"} ${count}`);
      lines.push(`${name}_sum{${labels}} ${sum}`, `${name}_count{${labels}} ${count}`);
    }
    return lines;
  }
}

const head = (name: string, type: string, help: string) => [
  `# HELP ${name} ${help}`,
  `# TYPE ${name} ${type}`,
];
