/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Express application factory for FL-Agent backend foundation (FL-002B).
 *
 * Security posture:
 * - Exposes only GET /api/health with non-sensitive metadata.
 * - Denies all other /api/* requests with JSON 404 (no public case-data endpoints).
 * - Disables x-powered-by and sets nosniff / no-referrer headers.
 * - Omits X-Frame-Options so the preview iframe continues to render cleanly.
 * - Does not enable wildcard CORS.
 */

import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { HealthResponse } from '../src/shared/types.ts';
import type { ServerConfig } from './config/env.ts';
import { createIsolationMiddleware } from './middleware/isolation.ts';
import { RULES_VERSION } from './rules/constants.ts';
import type { ReadOnlyStorageAdapter } from './storage/types.ts';

export interface AppDependencies {
  config: ServerConfig;
  storage: ReadOnlyStorageAdapter;
}

export function createApp({ config }: AppDependencies): express.Express {
  const app = express();

  app.disable('x-powered-by');

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Block server-side files, backend bundles, configs, dotfiles, tests, and traversal paths
  // before any API, Vite dev middleware, or static handler executes.
  app.use(createIsolationMiddleware(config.nodeEnv));

  app.use(express.json({ limit: config.requestBodyLimit }));

  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'fl-agent-backend-foundation',
      mode: 'educational-demo-foundation',
      rulesVersion: RULES_VERSION,
      storageDriver: config.storageDriver,
      publicCaseEndpointsEnabled: false,
      aiIntegrationEnabled: false,
      timestamp: new Date().toISOString(),
    };
    res.status(200).json(payload);
  });

  // Deny by default for all other API paths (no public case-data endpoints in FL-002B).
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Handle malformed JSON bodies without leaking stack traces.
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({ error: 'Invalid JSON request body' });
      return;
    }
    next(err);
  });

  return app;
}
