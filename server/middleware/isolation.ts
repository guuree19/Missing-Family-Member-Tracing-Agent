/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Request-path isolation middleware and production static-asset mounting for FL-Agent.
 *
 * Ensures server-side source files, compiled backend bundles, internal seed records,
 * environment/config files, tests, and encoded traversal variants return JSON 404
 * in both development and production — never falling through to the SPA index.html.
 */

import path from 'node:path';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { NodeEnv } from '../config/env.ts';

const BLOCKED_TOP_DIRS: ReadonlySet<string> = new Set([
  'server',
  'dist',
  'dist-server',
  'tests',
  'test',
  'coverage',
  'scripts',
  'build',
  '@fs',
]);

const PROD_EXTRA_BLOCKED_TOP_DIRS: ReadonlySet<string> = new Set([
  'src',
  'node_modules',
  '@vite',
  '@react-refresh',
  '@id',
]);

// Exact Vite browser-client runtime modules imported by /@vite/client in development only.
const ALLOWED_DEV_NODE_MODULE_PATHS: ReadonlySet<string> = new Set([
  '/node_modules/vite/dist/client/env.mjs',
  '/node_modules/vite/dist/client/client.mjs',
]);

const BLOCKED_ROOT_FILES: ReadonlySet<string> = new Set([
  '/server.ts',
  '/server.js',
  '/server.mjs',
  '/server.cjs',
  '/server.js.map',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/bun.lockb',
  '/pnpm-lock.yaml',
  '/yarn.lock',
  '/tsconfig.json',
  '/metadata.json',
  '/agents.md',
  '/readme.md',
  '/dockerfile',
  '/firebase.json',
  '/firestore.rules',
  '/firebase-applet-config.json',
]);

const BLOCKED_ROOT_PREFIXES: ReadonlyArray<string> = [
  '/tsconfig.',
  '/vite.config.',
  '/docker-compose.',
  '/server.',
  '/dist/',
  '/dist-server/',
  '/src/shared',
];

const ALWAYS_BLOCKED_EXTENSIONS: ReadonlyArray<string> = [
  '.map',
  '.env',
  '.pem',
  '.key',
  '.cert',
  '.crt',
  '.sql',
  '.sqlite',
  '.db',
  '.bak',
  '.old',
  '.orig',
  '.log',
  '.lock',
  '.rules',
];

const MAX_DECODE_PASSES = 3;

function sendNotFound(res: Response): void {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.status(404).json({ error: 'Not found' });
}

/**
 * Decodes and normalizes a raw request URL path strictly.
 * Returns null if the path contains malformed percent-encoding, null bytes,
 * persistent encoding after repeated decoding, or directory traversal segments.
 */
export function normalizeRequestPath(rawUrl: string): string | null {
  const withoutQuery = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  if (!withoutQuery) {
    return '/';
  }

  let decoded = withoutQuery;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    let next: string;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      return null;
    }
    if (next === decoded) {
      break;
    }
    decoded = next;
  }

  // Reject any lingering percent-encoding or null bytes after bounded decoding.
  if (/%[0-9a-fA-F]{2}/.test(decoded) || decoded.includes('\0') || decoded.includes('%')) {
    return null;
  }

  // Normalize Windows-style backslashes before segment inspection.
  const slashNormalized = decoded.replace(/\\/g, '/');

  // Block any explicit dot-dot traversal segment before posix normalization collapses it.
  const rawSegments = slashNormalized.split('/');
  if (rawSegments.some((segment) => segment === '..')) {
    return null;
  }

  // Collapse multiple leading slashes and normalize dot segments.
  let normalized = path.posix.normalize(slashNormalized.startsWith('/') ? slashNormalized : `/${slashNormalized}`);
  normalized = normalized.replace(/^\/+/, '/');

  // Defensive re-check for traversal after normalization.
  if (normalized.split('/').some((segment) => segment === '..')) {
    return null;
  }

  return normalized.toLowerCase();
}

/**
 * Determines whether a normalized, lowercased URL path must be blocked.
 */
export function isForbiddenRequestPath(normalizedPath: string, nodeEnv: NodeEnv): boolean {
  if (normalizedPath === '/') {
    return false;
  }

  const segments = normalizedPath.split('/').filter(Boolean);
  const firstSegment = segments[0] ?? '';

  if (BLOCKED_TOP_DIRS.has(firstSegment)) {
    return true;
  }

  if (nodeEnv === 'production' && PROD_EXTRA_BLOCKED_TOP_DIRS.has(firstSegment)) {
    return true;
  }

  // In dev/test, block direct access to node_modules except Vite's pre-bundled dep cache
  // and exact Vite browser-client runtime modules required by /@vite/client.
  const isAllowedDevViteClientModule =
    nodeEnv !== 'production' && ALLOWED_DEV_NODE_MODULE_PATHS.has(normalizedPath);
  if (nodeEnv !== 'production' && firstSegment === 'node_modules') {
    const isViteDepCache =
      normalizedPath.startsWith('/node_modules/.vite/') &&
      !normalizedPath.endsWith('.map');
    if (!isViteDepCache && !isAllowedDevViteClientModule) {
      return true;
    }
  }

  // Block any dotfile or dot-directory anywhere (except /node_modules/.vite/* in dev/test).
  const isAllowedDevViteCache =
    nodeEnv !== 'production' && normalizedPath.startsWith('/node_modules/.vite/');
  if (!isAllowedDevViteCache && segments.some((segment) => segment.startsWith('.'))) {
    return true;
  }

  if (BLOCKED_ROOT_FILES.has(normalizedPath)) {
    return true;
  }

  if (
    BLOCKED_ROOT_PREFIXES.some(
      (prefix) => normalizedPath === prefix || normalizedPath.startsWith(prefix)
    )
  ) {
    return true;
  }

  if (ALWAYS_BLOCKED_EXTENSIONS.some((ext) => normalizedPath.endsWith(ext))) {
    return true;
  }

  // In development, block TypeScript/JS files outside /src/, /node_modules/.vite/, and Vite virtual prefixes.
  if (nodeEnv !== 'production') {
    const isSrcFile = normalizedPath.startsWith('/src/') && !normalizedPath.startsWith('/src/shared');
    const isViteVirtual =
      normalizedPath.startsWith('/@vite/') ||
      normalizedPath === '/@react-refresh' ||
      normalizedPath.startsWith('/@id/');
    if (
      (normalizedPath.endsWith('.ts') ||
        normalizedPath.endsWith('.tsx') ||
        normalizedPath.endsWith('.mts') ||
        normalizedPath.endsWith('.cts') ||
        normalizedPath.endsWith('.js') ||
        normalizedPath.endsWith('.mjs') ||
        normalizedPath.endsWith('.cjs')) &&
      !isSrcFile &&
      !isAllowedDevViteCache &&
      !isAllowedDevViteClientModule &&
      !isViteVirtual
    ) {
      return true;
    }
  }

  // In production, never serve arbitrary root/subpath files with extensions outside /assets/ and /index.html.
  if (nodeEnv === 'production') {
    const isApi = normalizedPath === '/api' || normalizedPath.startsWith('/api/');
    const isAllowedHtml = normalizedPath === '/index.html';
    const isAssets = normalizedPath.startsWith('/assets/');
    if (!isApi && !isAllowedHtml && !isAssets) {
      const lastSegment = segments[segments.length - 1] ?? '';
      if (lastSegment.includes('.')) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Express middleware enforcing path isolation prior to API, Vite, or static handlers.
 */
export function createIsolationMiddleware(nodeEnv: NodeEnv) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const rawTarget = req.originalUrl || req.url || req.path || '/';
    const normalizedOriginal = normalizeRequestPath(rawTarget);
    const normalizedPath = normalizeRequestPath(req.path || '/');

    if (
      normalizedOriginal === null ||
      normalizedPath === null ||
      isForbiddenRequestPath(normalizedOriginal, nodeEnv) ||
      isForbiddenRequestPath(normalizedPath, nodeEnv)
    ) {
      sendNotFound(res);
      return;
    }

    next();
  };
}

/**
 * Mounts production frontend serving strictly limited to approved frontend assets:
 * - /assets/* serves files exclusively from <distDir>/assets (never <distDir> root).
 * - / and /index.html serve <distDir>/index.html.
 * - Extension-less GET/HEAD SPA navigation routes serve <distDir>/index.html.
 * - All other requests return JSON 404 (never fall through to index.html).
 */
export function mountProductionStaticAssets(app: express.Express, distDir: string): void {
  const resolvedDistDir = path.resolve(distDir);
  const assetsDir = path.join(resolvedDistDir, 'assets');
  const indexHtmlPath = path.join(resolvedDistDir, 'index.html');

  app.use(
    '/assets',
    express.static(assetsDir, {
      dotfiles: 'deny',
      index: false,
      extensions: false,
      redirect: false,
      fallthrough: false,
    })
  );

  // Convert missing/forbidden /assets/* errors from fallthrough: false into clean JSON 404.
  app.use('/assets', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err && typeof err === 'object' && 'status' in err) {
      sendNotFound(res);
      return;
    }
    next(err);
  });

  app.get(['/', '/index.html'], (_req: Request, res: Response) => {
    res.sendFile(indexHtmlPath);
  });

  app.use((req: Request, res: Response) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendNotFound(res);
      return;
    }
    const normalized = normalizeRequestPath(req.originalUrl || req.path || '/');
    if (normalized === null || isForbiddenRequestPath(normalized, 'production')) {
      sendNotFound(res);
      return;
    }
    const segments = normalized.split('/').filter(Boolean);
    const lastSegment = segments[segments.length - 1] ?? '';
    if (lastSegment.includes('.')) {
      sendNotFound(res);
      return;
    }
    res.sendFile(indexHtmlPath);
  });
}
