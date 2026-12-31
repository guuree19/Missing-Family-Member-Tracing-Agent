/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { createApp } from '../server/app.ts';
import { loadConfig } from '../server/config/env.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import {
  createInMemoryStorage,
  createInMemoryTestFixtureHarness,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';

describe('InMemoryStorageAdapter', () => {
  it('supports fictional seed records, defensive cloning, updates, and append-only audit log', async () => {
    // FL-002J.1 intentionally changed expectation: createInMemoryStorage() returns a
    // strictly read-only ReadOnlyStorageAdapter with zero direct mutation methods.
    const publicStorage = createInMemoryStorage();
    assert.equal(publicStorage.driver, 'memory');
    assert.equal('withTransaction' in publicStorage, false);
    assert.equal('update' in publicStorage.cases, false);
    assert.equal('save' in publicStorage.cases, false);
    assert.equal('append' in publicStorage.audit, false);

    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    assert.equal(storage.driver, 'memory');

    await seedSyntheticDemoData(storage);
    const loaded = await storage.cases.getById('TR-DEMO-4029');
    assert.ok(loaded);
    assert.equal(loaded.label, 'Person A (Demo)');

    // Mutating returned object must not mutate stored state.
    loaded.label = 'MUTATED';
    const reloaded = await storage.cases.getById('TR-DEMO-4029');
    assert.equal(reloaded?.label, 'Person A (Demo)');

    // FL-002H intentionally changed expectation: mutating immutable id now rejects
    // instead of silently overwriting it back to the stored id.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.cases.update('TR-DEMO-4029', (curr) => ({
            ...curr,
            id: 'TAMPERED-ID',
            notesPlaceholder: 'Should reject',
          }))
        ),
      (err: unknown) =>
        err instanceof Error &&
        'code' in err &&
        (err as { code?: string }).code === 'IMMUTABLE_FIELD_MUTATION'
    );
    const updated = await harness.withFixtureTransaction((tx) =>
      tx.cases.update(
        'TR-DEMO-4029',
        (curr) => ({
          ...curr,
          notesPlaceholder: 'Updated fictional note',
        }),
        { expectedVersion: 1 }
      )
    );
    assert.equal(updated?.id, 'TR-DEMO-4029');
    assert.equal(updated?.version, 2);
    assert.equal(updated?.notesPlaceholder, 'Updated fictional note');
    assert.equal(await storage.cases.getById('TAMPERED-ID'), null);

    // Updates and matches
    const updates = await storage.cases.listUpdatesByCaseId('TR-DEMO-4029');
    assert.equal(updates.length, 2);
    const matches = await storage.matches.listByCaseId('TR-DEMO-4029');
    assert.equal(matches.length, 1);
    assert.equal(matches[0].status, 'Pending Verification');

    // Append-only audit log with defensive cloning
    const event = await harness.withFixtureTransaction((tx) =>
      tx.audit.append({
        id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440901',
        timestamp: '2026-01-16T09:00:00.000Z',
        actorId: 'demo-caseworker-01',
        actorRole: 'caseworker',
        action: 'evaluate_match_verification',
        targetType: 'match',
        targetId: 'MAT-DEMO-001',
        outcome: 'blocked',
        reasonCodes: ['MATCH_VERIFICATION_BLOCKED'],
        rulesVersion: RULES_VERSION,
      })
    );
    event.outcome = 'allowed';
    const events = await storage.audit.listByTarget('match', 'MAT-DEMO-001');
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'blocked');
  });
});

describe('Express backend foundation HTTP routes', () => {
  it('exposes GET /api/health with security headers and denies all other /api/* paths', async () => {
    const config = loadConfig({ NODE_ENV: 'test', PORT: '3000' });
    const storage = createInMemoryStorage();
    await seedSyntheticDemoData(storage);
    const app = createApp({ config, storage });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const address = server.address();
      assert.ok(address && typeof address === 'object');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('x-powered-by'), null);
      assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(healthRes.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(healthRes.headers.get('cache-control'), 'no-store');
      assert.equal(healthRes.headers.get('x-frame-options'), null);
      assert.equal(healthRes.headers.get('access-control-allow-origin'), null);

      const body = (await healthRes.json()) as Record<string, unknown>;
      assert.equal(body.status, 'ok');
      assert.equal(body.service, 'fl-agent-backend-foundation');
      assert.equal(body.mode, 'educational-demo-foundation');
      assert.equal(body.rulesVersion, RULES_VERSION);
      assert.equal(body.storageDriver, 'memory');
      assert.equal(body.publicCaseEndpointsEnabled, false);
      assert.equal(body.aiIntegrationEnabled, false);
      assert.equal(typeof body.timestamp, 'string');

      // Deny-by-default for any case or admin endpoints
      for (const path of ['/api/cases', '/api/admin/cases', '/api/matches', '/api/unknown']) {
        const res = await fetch(`${baseUrl}${path}`);
        assert.equal(res.status, 404, `Expected 404 for ${path}`);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const json = (await res.json()) as { error?: string };
        assert.equal(json.error, 'Not found');
      }

      // Malformed JSON returns 400 without stack trace
      const badJsonRes = await fetch(`${baseUrl}/api/health`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json',
      });
      assert.equal(badJsonRes.status, 400);
      const badJsonBody = (await badJsonRes.json()) as { error?: string };
      assert.equal(badJsonBody.error, 'Invalid JSON request body');
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });
});
