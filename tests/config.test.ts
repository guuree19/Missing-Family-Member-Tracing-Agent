/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../server/config/env.ts';

describe('loadConfig', () => {
  it('applies safe zero-cost defaults when env is empty', () => {
    const cfg = loadConfig({});
    assert.equal(cfg.nodeEnv, 'development');
    assert.equal(cfg.port, 3000);
    assert.equal(cfg.host, '0.0.0.0');
    assert.equal(cfg.storageDriver, 'memory');
    assert.equal(cfg.appUrl, undefined);
    assert.equal(cfg.requestBodyLimit, '100kb');
    assert.equal(Object.isFrozen(cfg), true);
  });

  it('accepts valid explicit settings', () => {
    const cfg = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      HOST: '127.0.0.1',
      STORAGE_DRIVER: 'memory',
      APP_URL: 'https://demo.example.org/app',
    });
    assert.equal(cfg.nodeEnv, 'production');
    assert.equal(cfg.port, 8080);
    assert.equal(cfg.host, '127.0.0.1');
    assert.equal(cfg.storageDriver, 'memory');
    assert.equal(cfg.appUrl, 'https://demo.example.org/app');
  });

  it('ignores the placeholder MY_APP_URL value', () => {
    const cfg = loadConfig({ APP_URL: 'MY_APP_URL' });
    assert.equal(cfg.appUrl, undefined);
  });

  it('fails closed on invalid NODE_ENV', () => {
    assert.throws(() => loadConfig({ NODE_ENV: 'staging' }), /Invalid NODE_ENV/);
  });

  it('fails closed on invalid PORT values', () => {
    assert.throws(() => loadConfig({ PORT: '0' }), /Invalid PORT/);
    assert.throws(() => loadConfig({ PORT: '70000' }), /Invalid PORT/);
    assert.throws(() => loadConfig({ PORT: '3000.5' }), /Invalid PORT/);
    assert.throws(() => loadConfig({ PORT: 'abc' }), /Invalid PORT/);
  });

  it('fails closed on empty or whitespace HOST', () => {
    assert.throws(() => loadConfig({ HOST: '   ' }), /Invalid HOST/);
    assert.throws(() => loadConfig({ HOST: 'bad host' }), /Invalid HOST/);
  });

  it('rejects non-memory STORAGE_DRIVER in FL-002B', () => {
    assert.throws(
      () => loadConfig({ STORAGE_DRIVER: 'postgres' }),
      /Unsupported STORAGE_DRIVER/
    );
  });

  it('rejects invalid or non-http APP_URL values', () => {
    assert.throws(() => loadConfig({ APP_URL: 'not-a-url' }), /Invalid APP_URL/);
    assert.throws(() => loadConfig({ APP_URL: 'javascript:alert(1)' }), /Invalid APP_URL protocol/);
  });
});
