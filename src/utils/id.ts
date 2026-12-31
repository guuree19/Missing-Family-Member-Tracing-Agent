/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Cryptographic identifier helpers using built-in Web Crypto API (no external dependencies).
 * Works in modern browsers and Node.js 22+. Fails closed when Web Crypto is unavailable
 * rather than falling back to Math.random().
 */

function requireWebCrypto(): Crypto {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('Cryptographic random generator (crypto.getRandomValues) is unavailable.');
  }
  return webCrypto;
}

/**
 * Generates a uniformly distributed random integer in [min, maxExclusive) using
 * rejection sampling over Uint32Array to avoid modulo bias.
 */
export function cryptoRandomInt(min: number, maxExclusive: number): number {
  if (
    !Number.isSafeInteger(min) ||
    !Number.isSafeInteger(maxExclusive) ||
    maxExclusive <= min
  ) {
    throw new RangeError('Invalid range for cryptographic random integer generation.');
  }

  const range = maxExclusive - min;
  const maxUint32 = 0x100000000;
  if (range > maxUint32) {
    throw new RangeError('Requested random range exceeds uint32 capacity.');
  }

  const limit = maxUint32 - (maxUint32 % range);
  const webCrypto = requireWebCrypto();
  const buffer = new Uint32Array(1);

  while (true) {
    webCrypto.getRandomValues(buffer);
    const value = buffer[0];
    if (value < limit) {
      return min + (value % range);
    }
  }
}

export function generateDemoCaseId(existingIds?: Iterable<string>): {
  id: string;
  demoLookupPin: string;
} {
  const taken = existingIds ? new Set(existingIds) : null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const serial = cryptoRandomInt(1000, 10000).toString();
    const id = `TR-${serial}`;
    if (!taken || !taken.has(id)) {
      return { id, demoLookupPin: serial };
    }
  }
  throw new Error('Unable to allocate a unique fictional demo case ID.');
}

export function generateDemoMatchId(existingIds?: Iterable<string>): string {
  const taken = existingIds ? new Set(existingIds) : null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const serial = cryptoRandomInt(100, 10000).toString();
    const id = `MT-${serial}`;
    if (!taken || !taken.has(id)) {
      return id;
    }
  }
  throw new Error('Unable to allocate a unique fictional demo match ID.');
}

export function generateDemoBadgeId(existingIds?: Iterable<string>): string {
  const taken = existingIds ? new Set(existingIds) : null;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const serial = cryptoRandomInt(1000, 10000).toString();
    const id = `DEMO-${serial}`;
    if (!taken || !taken.has(id)) {
      return id;
    }
  }
  throw new Error('Unable to allocate a unique fictional demo badge ID.');
}

export function generateDemoEventId(prefix: string): string {
  const webCrypto = requireWebCrypto();
  if (typeof webCrypto.randomUUID === 'function') {
    return `${prefix}-${webCrypto.randomUUID()}`;
  }
  const bytes = new Uint8Array(16);
  webCrypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${hex}`;
}
