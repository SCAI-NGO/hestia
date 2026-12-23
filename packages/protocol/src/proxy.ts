// SPDX-License-Identifier: Apache-2.0

// The proxy for addresses that do not answer a browser: what an app asks, and what a person decides.
import * as v from 'valibot';

/**
 * `ANY /api/v1/proxy`: the request as it should reach the target, with these headers on top. `Authorization` belongs
 * to the target, so Hestia's own token has a header of its own.
 */
export const proxyHeaders = {
  target: 'X-Hestia-Target',
  authorization: 'X-Hestia-Authorization',
  /**
   * On every answer that comes from the target: the status it gave. An answer without it is Hestia's own. The two
   * differ for redirects, which come as 300, since a browser would follow them by itself with these very headers.
   */
  status: 'X-Hestia-Status',
} as const;

export const proxyLimits = {
  bodyBytes: 64 * 1024 * 1024,
  /** Of one app, in one browser, at the same time. */
  calls: 64,
  /** Of one app. More than that are not kept. */
  waiting: 20,
} as const;

/** Instead of an origin: every public address. */
export const anyTarget = '*';

/** `GET /api/v1/proxy/targets`: what the app may reach. The proxy asks the same with the app's token. */
export const ProxyAccess = v.object({
  /** The same for all tokens of one app in one browser, so that the proxy can count its calls. */
  grant: v.string(),
  /** The app's own address. */
  origin: v.string(),
  /** When the token ends, in seconds. */
  expiresAt: v.number(),
  any: v.boolean(),
  targets: v.array(v.object({ origin: v.string(), approved: v.boolean() })),
});
export type ProxyAccess = v.InferOutput<typeof ProxyAccess>;

/** `POST /api/v1/proxy/targets`: asks the person for one more. */
export const TargetRequest = v.object({ origin: v.pipe(v.string(), v.maxLength(300)) });
export const TargetAnswer = v.object({ status: v.picklist(['approved', 'waiting']) });
export type TargetAnswer = v.InferOutput<typeof TargetAnswer>;

/** `GET /auth/targets`: for the person, by the domain under which the apps store their data. */
export const Targets = v.object({
  apps: v.array(
    v.object({
      domain: v.string(),
      /** The addresses of the apps that can use this now. */
      origins: v.array(v.string()),
      any: v.boolean(),
      targets: v.array(v.object({ origin: v.string(), approved: v.boolean() })),
    }),
  ),
  /** The person has a home link, which would keep this from Hestia's eyes. */
  hasHome: v.boolean(),
});
export type Targets = v.InferOutput<typeof Targets>;

/** `POST /auth/targets/approve` and `/auth/targets/end`. */
export const TargetRef = v.object({ domain: v.string(), origin: v.string() });
export type TargetRef = v.InferOutput<typeof TargetRef>;
