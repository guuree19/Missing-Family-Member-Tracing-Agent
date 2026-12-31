/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config/env.ts';
import {
  isForbiddenRequestPath,
  mountProductionStaticAssets,
  normalizeRequestPath,
} from '../server/middleware/isolation.ts';
import {
  createInMemoryStorage,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';

const FORBIDDEN_PATHS: ReadonlyArray<string> = [
  '/server.js',
  '/server.js.map',
  '/dist/server.js',
  '/dist-server/server.js',
  '/server/storage/inMemoryStorage.ts',
  '/server/rules/caseRules.ts',
  '/server.ts',
  '/.env',
  '/.env.example',
  '/.gitignore',
  '/package.json',
  '/package-lock.json',
  '/bun.lock',
  '/tsconfig.json',
  '/vite.config.ts',
  '/metadata.json',
  '/AGENTS.md',
  '/tests/config.test.ts',
  '/src/shared/types.ts',
  '/node_modules/express/package.json',
  '/assets/index-BTiar722.js.map',
  '/%73erver.js',
  '/%2573erver.js',
  '/server%2fstorage%2finMemoryStorage.ts',
  '/server%5cstorage%5cinMemoryStorage.ts',
  '/assets/../server.js',
  '/foo/../../.env',
  '/@fs/app/applet/server.ts',
  '/server.js%00.png',
  '/SERVER.JS',
  '/Dist/Server.js',
  '//server.js',
  '/%E0%A4%A',
];

async function withServer(
  app: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

describe('normalizeRequestPath and isForbiddenRequestPath', () => {
  it('rejects malformed encoding, null bytes, and dot-dot traversal', () => {
    assert.equal(normalizeRequestPath('/%E0%A4%A'), null);
    assert.equal(normalizeRequestPath('/server.js%00.png'), null);
    assert.equal(normalizeRequestPath('/assets/../server.js'), null);
    assert.equal(normalizeRequestPath('/server%2f..%2f.env'), null);
    assert.equal(normalizeRequestPath('/%25252573erver.js'), null);
  });

  it('decodes single and double encoded paths and normalizes backslashes/case', () => {
    assert.equal(normalizeRequestPath('/%73erver.js'), '/server.js');
    assert.equal(normalizeRequestPath('/%2573erver.js'), '/server.js');
    assert.equal(
      normalizeRequestPath('/server%5cstorage%5cinMemoryStorage.ts'),
      '/server/storage/inmemorystorage.ts'
    );
    assert.equal(normalizeRequestPath('/Dist/Server.js?raw=1#top'), '/dist/server.js');
  });

  it('permits legitimate dev frontend paths while blocking server/config/test files', () => {
    assert.equal(isForbiddenRequestPath('/', 'development'), false);
    assert.equal(isForbiddenRequestPath('/index.html', 'development'), false);
    assert.equal(isForbiddenRequestPath('/src/main.tsx', 'development'), false);
    assert.equal(isForbiddenRequestPath('/@vite/client', 'development'), false);
    assert.equal(isForbiddenRequestPath('/@react-refresh', 'development'), false);
    assert.equal(
      isForbiddenRequestPath('/node_modules/.vite/deps/react.js', 'development'),
      false
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/vite/dist/client/env.mjs', 'development'),
      false
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/vite/dist/client/env.mjs.map', 'development'),
      true
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/vite/dist/node/index.js', 'development'),
      true
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/vite/package.json', 'development'),
      true
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/vite/dist/client/env.mjs', 'production'),
      true
    );
    assert.equal(
      isForbiddenRequestPath('/node_modules/.vite/deps/react.js.map', 'development'),
      true
    );
    assert.equal(isForbiddenRequestPath('/node_modules/express/package.json', 'development'), true);
    assert.equal(isForbiddenRequestPath('/src/shared/types.ts', 'development'), true);
  });
});

describe('Development mode HTTP isolation', () => {
  it('blocks forbidden paths with JSON 404 before reaching Vite dev middleware', async () => {
    const config = loadConfig({ NODE_ENV: 'development', PORT: '3000' });
    const storage = createInMemoryStorage();
    await seedSyntheticDemoData(storage);
    const app = createApp({ config, storage });

    // Simulate Vite dev middleware that would otherwise serve arbitrary workspace files.
    app.use((req, res) => {
      res.status(200).type('text/plain').send(`VITE_SERVED:${req.path}`);
    });

    await withServer(app, async (baseUrl) => {
      for (const targetPath of [
        ...FORBIDDEN_PATHS,
        '/node_modules/vite/dist/client/env.mjs.map',
        '/node_modules/vite/dist/node/index.js',
        '/node_modules/vite/package.json',
      ]) {
        const res = await fetch(`${baseUrl}${targetPath}`);
        assert.equal(res.status, 404, `DEV expected 404 for ${targetPath}`);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
        const body = await res.text();
        assert.ok(!body.includes('VITE_SERVED:'), `DEV leaked path to Vite: ${targetPath}`);
        assert.ok(!body.includes('CONTACT-PLACEHOLDER-A'), `DEV leaked seed data: ${targetPath}`);
        assert.deepEqual(JSON.parse(body), { error: 'Not found' });
      }

      // Legitimate dev routes still reach Vite and health endpoint works.
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);
      const srcMain = await fetch(`${baseUrl}/src/main.tsx`);
      assert.equal(srcMain.status, 200);
      assert.equal(await srcMain.text(), 'VITE_SERVED:/src/main.tsx');
      const viteEnv = await fetch(`${baseUrl}/node_modules/vite/dist/client/env.mjs`);
      assert.equal(viteEnv.status, 200);
      assert.equal(await viteEnv.text(), 'VITE_SERVED:/node_modules/vite/dist/client/env.mjs');
      const root = await fetch(`${baseUrl}/`);
      assert.equal(root.status, 200);
    });
  });
});

describe('Production mode HTTP isolation', () => {
  it('serves only approved dist/assets files and index.html while blocking forbidden paths even if stray files exist in dist/', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-agent-dist-'));
    const assetsDir = path.join(tmpDist, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(path.join(tmpDist, 'index.html'), '<!doctype html><html><body>OK_SPA</body></html>');
    // Intentionally place a fake server.js inside dist root to prove express.static cannot serve it.
    fs.writeFileSync(path.join(tmpDist, 'server.js'), 'CONTACT-PLACEHOLDER-A SECRET_BACKEND');
    fs.writeFileSync(path.join(assetsDir, 'app-test.js'), 'console.log("frontend-ok");');
    fs.writeFileSync(path.join(assetsDir, '.hidden'), 'SECRET_DOTFILE');
    fs.writeFileSync(path.join(assetsDir, 'app-test.js.map'), 'SECRET_SOURCEMAP');

    try {
      const config = loadConfig({ NODE_ENV: 'production', PORT: '3000' });
      const storage = createInMemoryStorage();
      await seedSyntheticDemoData(storage);
      const app = createApp({ config, storage });
      mountProductionStaticAssets(app, tmpDist);

      await withServer(app, async (baseUrl) => {
        for (const targetPath of [
          ...FORBIDDEN_PATHS,
          '/src/main.tsx',
          '/@vite/client',
          '/node_modules/vite/dist/client/env.mjs',
          '/assets/.hidden',
          '/assets/app-test.js.map',
          '/missing-file.js',
          '/random-config.json',
        ]) {
          const res = await fetch(`${baseUrl}${targetPath}`);
          assert.equal(res.status, 404, `PROD expected 404 for ${targetPath}`);
          assert.equal(res.headers.get('cache-control'), 'no-store');
          const body = await res.text();
          assert.ok(!body.includes('OK_SPA'), `PROD fell through to index.html for ${targetPath}`);
          assert.ok(!body.includes('SECRET_'), `PROD leaked secret file for ${targetPath}`);
          assert.ok(!body.includes('CONTACT-PLACEHOLDER-A'), `PROD leaked seed data for ${targetPath}`);
          assert.deepEqual(JSON.parse(body), { error: 'Not found' });
        }

        // Legitimate production frontend routes and health endpoint work.
        const health = await fetch(`${baseUrl}/api/health`);
        assert.equal(health.status, 200);

        const root = await fetch(`${baseUrl}/`);
        assert.equal(root.status, 200);
        assert.ok((await root.text()).includes('OK_SPA'));

        const idx = await fetch(`${baseUrl}/index.html`);
        assert.equal(idx.status, 200);
        assert.ok((await idx.text()).includes('OK_SPA'));

        const asset = await fetch(`${baseUrl}/assets/app-test.js`);
        assert.equal(asset.status, 200);
        assert.ok((await asset.text()).includes('frontend-ok'));

        const spaNav = await fetch(`${baseUrl}/portal`);
        assert.equal(spaNav.status, 200);
        assert.ok((await spaNav.text()).includes('OK_SPA'));
      });
    } finally {
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });
});
