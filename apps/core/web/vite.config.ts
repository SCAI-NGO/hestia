// SPDX-License-Identifier: AGPL-3.0-only
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // A small font inlined as `data:` is refused by the core's content security policy.
    assetsInlineLimit: 0,
  },
  // The tests run the real OPAQUE, which is slow on purpose.
  test: { environment: 'jsdom', testTimeout: 20_000, setupFiles: './src/i18n.ts' },
});
