// SPDX-License-Identifier: AGPL-3.0-only

// Does for the page `/strict` what needs WebAssembly: the encryption for the home, and Argon2id for the passphrase.
import { argon2id } from 'hash-wasm';
import { serveNoise } from 'hestia-client/noise-worker';

serveNoise();
addEventListener('message', async ({ data }) => {
  if (!data?.stretch) return;
  const { bytes, salt, memory, passes } = data.stretch;
  const key = await argon2id({
    password: bytes,
    salt,
    memorySize: memory,
    iterations: passes,
    parallelism: 1,
    hashLength: 32,
    outputType: 'binary',
  });
  data.port.postMessage(key);
});
