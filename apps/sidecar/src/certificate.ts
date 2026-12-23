// SPDX-License-Identifier: AGPL-3.0-only
import 'reflect-metadata';
import { createPrivateKey, X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { hostname } from 'node:os';
import { join } from 'node:path';
import * as x509 from '@peculiar/x509';

const day = 24 * 60 * 60_000;
/** The most that Apple's systems accept. */
const lasts = 825 * day;
const renewedBefore = 30 * day;

export interface Certificate {
  cert: string;
  key: string;
  /** SHA-256, spelled as browsers show it. */
  fingerprint: string;
}

/**
 * What the pages are served with. Without files of one's own, one made here and kept: nobody vouches for it, but the
 * fingerprint in the log shows whether it is the right one.
 */
export async function certificateFor(
  folder: string,
  { names, own }: { names: readonly string[]; own?: { cert: string; key: string } },
): Promise<Certificate> {
  if (own) return ownCertificate(own);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const files = { cert: join(folder, 'certificate.pem'), key: join(folder, 'certificate.key') };
  const wanted = names.map((name) => name.toLowerCase());
  const kept = existsSync(files.cert) && existsSync(files.key) ? read(files) : null;
  // The computer's own name is left out here: in a container it may change with every update.
  if (kept && isGood(kept.cert, ['localhost', ...wanted])) return kept;
  const made = await make(['localhost', '127.0.0.1', '::1', hostname().toLowerCase(), ...wanted]);
  // The key first, and both beside their place: a key and a certificate that do not belong together are made anew.
  for (const [path, content] of [
    [files.key, made.key],
    [files.cert, made.cert],
  ] as const) {
    writeFileSync(`${path}.new`, content, { mode: 0o600 });
    chmodSync(`${path}.new`, 0o600);
    renameSync(`${path}.new`, path);
  }
  return made;
}

function ownCertificate(own: { cert: string; key: string }): Certificate {
  // The message names the file, and nothing of what is in it.
  const [cert, key] = [readFileSync(own.cert, 'utf8'), readFileSync(own.key, 'utf8')];
  const certificate = read(own);
  if (!certificate) {
    throw new Error(`${own.cert} and ${own.key} do not belong together, or are not PEM files.`);
  }
  return { ...certificate, cert, key };
}

/** Null if the two do not belong together. */
function read(files: { cert: string; key: string }): Certificate | null {
  const [cert, key] = [readFileSync(files.cert, 'utf8'), readFileSync(files.key, 'utf8')];
  try {
    const certificate = new X509Certificate(cert);
    if (!certificate.checkPrivateKey(createPrivateKey(key))) return null;
    return { cert, key, fingerprint: certificate.fingerprint256 };
  } catch {
    return null;
  }
}

function isGood(pem: string, names: string[]): boolean {
  const certificate = new X509Certificate(pem);
  if (Date.parse(certificate.validTo) - Date.now() < renewedBefore) return false;
  return names.every((name) =>
    isIP(name) ? certificate.checkIP(name) : certificate.checkHost(name),
  );
}

async function make(names: string[]): Promise<Certificate> {
  const algorithm = { name: 'ECDSA', namedCurve: 'P-384', hash: 'SHA-384' };
  const keys = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify']);
  const now = Date.now();
  const certificate = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('hex'),
    name: [{ CN: ['Hestia at home'] }],
    // A clock that runs slow elsewhere would find it not valid yet.
    notBefore: new Date(now - day),
    notAfter: new Date(now - day + lasts),
    signingAlgorithm: algorithm,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth]),
      new x509.SubjectAlternativeNameExtension(
        [...new Set(names)].map((value) => ({ type: isIP(value) ? 'ip' : 'dns', value })),
      ),
    ],
  });
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keys.privateKey);
  const cert = certificate.toString('pem');
  return {
    cert,
    key: x509.PemConverter.encode(pkcs8, 'PRIVATE KEY'),
    fingerprint: new X509Certificate(cert).fingerprint256,
  };
}
