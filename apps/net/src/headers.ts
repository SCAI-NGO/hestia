// SPDX-License-Identifier: AGPL-3.0-only

// After Chatsundere's (apps/proxy-service/src/proxy/headers.ts at 3c9a55b).

// Between two neighbours only, or about the browser and the way the request took, which is nothing for the other side.
const notPassedOn =
  /^(connection|keep-alive|te|trailer|transfer-encoding|upgrade|host|content-length|accept-encoding|origin|referer|cookie|expect|forwarded|via|x-real-ip|(proxy|sec|x-forwarded|x-hestia)-.*)$/i;
// Between two neighbours only, or a word to the browser about the whole address, which here would be Hestia's.
const notPassedBack =
  /^(connection|keep-alive|te|trailer|transfer-encoding|upgrade|set-cookie2?|clear-site-data|strict-transport-security|alt-svc|nel|report-to|reporting-endpoints|service-worker-allowed|(proxy|access-control|x-hestia)-.*)$/i;

/** What the other side gets. Throws for what cannot be a header. */
export function passOn(headers: Iterable<[string, string]>): Headers {
  const passed = new Headers([...headers].filter(([name]) => !notPassedOn.test(name)));
  // Bun would unpack it anyway.
  passed.set('Accept-Encoding', 'identity');
  return passed;
}

/** What the app gets. */
export function passBack(headers: Headers): [string, string][] {
  // It may have been compressed all the same. It is unpacked here, so length and encoding no longer fit.
  const unpacked = headers.has('Content-Encoding');
  return [...headers].filter(
    ([name]) =>
      !notPassedBack.test(name) && !(unpacked && /^content-(encoding|length)$/i.test(name)),
  );
}
