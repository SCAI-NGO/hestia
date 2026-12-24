// SPDX-License-Identifier: AGPL-3.0-only
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // A small font inlined as `data:` is refused by the program's content security policy.
    assetsInlineLimit: 0,
  },
  test: { environment: 'jsdom', setupFiles: './src/i18n.ts' },
});
