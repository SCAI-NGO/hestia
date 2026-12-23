// SPDX-License-Identifier: AGPL-3.0-only

// The libraries of MCP check with Zod, which tries as soon as it is loaded whether it may make code from text. The
// policy forbids that, and the browser reports the try. So this has to be loaded before them.
import { config } from 'zod';

config({ jitless: true });
