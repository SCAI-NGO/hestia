// SPDX-License-Identifier: AGPL-3.0-only

// The worker of that app. Vite makes one classic script of it, which cannot load anything later.
import { serveNoise } from 'hestia-client/noise-worker';

serveNoise();
