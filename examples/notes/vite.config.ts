// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from 'vitest/config';

// Without React's plugin: it adds an inline script while developing, which the page's content security policy refuses.
export default defineConfig({
  // Relative, so that the build works in any folder of any web server.
  base: './',
  // Hestia knows the app by its origin, so another port would be another app.
  server: { port: 5173, strictPort: true },
  // A small font inlined as `data:` would be refused as well.
  build: { assetsInlineLimit: 0 },
});
