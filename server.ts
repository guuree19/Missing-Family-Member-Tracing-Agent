/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * FL-Agent Express entry point (FL-002B zero-cost backend foundation).
 * Mounts Vite middleware in development and serves the built SPA in production.
 * Seeds synthetic fictional records into in-memory storage only — no public case endpoints exist.
 */

import path from 'node:path';
import { loadConfig } from './server/config/env.ts';
import { createApp } from './server/app.ts';
import { mountProductionStaticAssets } from './server/middleware/isolation.ts';
import { createInMemoryStorage, seedSyntheticDemoData } from './server/storage/inMemoryStorage.ts';

async function startServer(): Promise<void> {
  const config = loadConfig();
  const storage = createInMemoryStorage();

  // Internal synthetic seed only; never served via any API endpoint in FL-002B/FL-002D.
  await seedSyntheticDemoData(storage);

  const app = createApp({ config, storage });

  if (config.nodeEnv !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    mountProductionStaticAssets(app, distDir);
  }

  app.listen(config.port, config.host, () => {
    console.log(
      `FL-Agent backend foundation listening on http://${config.host}:${config.port} (mode=${config.nodeEnv}, storage=${config.storageDriver})`
    );
  });
}

startServer().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Failed to start server: ${message}`);
  process.exit(1);
});
