/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Server-side environment configuration validator.
 * Fails closed on invalid values. Requires zero paid services or secrets in FL-002B.
 */

export type NodeEnv = 'development' | 'production' | 'test';
export type StorageDriver = 'memory';

export interface ServerConfig {
  nodeEnv: NodeEnv;
  port: number;
  host: string;
  storageDriver: StorageDriver;
  appUrl?: string;
  requestBodyLimit: string;
}

const VALID_NODE_ENVS: ReadonlySet<string> = new Set(['development', 'production', 'test']);
const VALID_STORAGE_DRIVERS: ReadonlySet<string> = new Set(['memory']);

export function loadConfig(rawEnv: Record<string, string | undefined> = process.env): ServerConfig {
  const errors: string[] = [];

  const rawNodeEnv = (rawEnv.NODE_ENV ?? 'development').trim().toLowerCase();
  if (!VALID_NODE_ENVS.has(rawNodeEnv)) {
    errors.push(`Invalid NODE_ENV "${rawNodeEnv}". Expected development, production, or test.`);
  }

  const rawPort = (rawEnv.PORT ?? '3000').trim();
  const parsedPort = Number(rawPort);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    errors.push(`Invalid PORT "${rawPort}". Expected an integer between 1 and 65535.`);
  }

  const host = (rawEnv.HOST ?? '0.0.0.0').trim();
  if (!host || /\s/.test(host)) {
    errors.push(`Invalid HOST "${host}". Must be a non-empty hostname or IP without spaces.`);
  }

  const rawDriver = (rawEnv.STORAGE_DRIVER ?? 'memory').trim().toLowerCase();
  if (!VALID_STORAGE_DRIVERS.has(rawDriver)) {
    errors.push(
      `Unsupported STORAGE_DRIVER "${rawDriver}". FL-002B permits only "memory" (no database is provisioned).`
    );
  }

  let appUrl: string | undefined;
  const rawAppUrl = rawEnv.APP_URL?.trim();
  if (rawAppUrl && rawAppUrl !== 'MY_APP_URL') {
    try {
      const parsed = new URL(rawAppUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        errors.push(`Invalid APP_URL protocol "${parsed.protocol}". Expected http: or https:.`);
      } else {
        appUrl = parsed.toString();
      }
    } catch {
      errors.push(`Invalid APP_URL "${rawAppUrl}". Expected a valid URL.`);
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid server configuration:\n- ${errors.join('\n- ')}`);
  }

  return Object.freeze({
    nodeEnv: rawNodeEnv as NodeEnv,
    port: parsedPort,
    host,
    storageDriver: rawDriver as StorageDriver,
    appUrl,
    requestBodyLimit: '100kb',
  });
}
