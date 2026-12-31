/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * FL-002J.6 regression tests — Technology and Dependency Cleanup (L-1 / L-2).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  cryptoRandomInt,
  generateDemoBadgeId,
  generateDemoCaseId,
  generateDemoEventId,
  generateDemoMatchId,
} from '../src/utils/id.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';

function collectFiles(dirPath: string, extensions: string[]): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, extensions));
    } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('FL-002J.6 cryptographic identifier helpers', () => {
  it('generates uniformly bounded integers using Web Crypto', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 200; i += 1) {
      const value = cryptoRandomInt(10, 20);
      assert.ok(Number.isInteger(value));
      assert.ok(value >= 10 && value < 20);
      seen.add(value);
    }
    assert.ok(seen.size >= 8, 'expected broad distribution across range [10, 20)');
    assert.throws(() => cryptoRandomInt(10, 10), RangeError);
    assert.throws(() => cryptoRandomInt(20, 10), RangeError);
  });

  it('generates formatted demo identifiers and avoids collisions', () => {
    const takenCaseIds = new Set(['TR-1000', 'TR-1001']);
    const caseId = generateDemoCaseId(takenCaseIds);
    assert.match(caseId.id, /^TR-[1-9]\d{3}$/);
    assert.equal(caseId.id, `TR-${caseId.demoLookupPin}`);
    assert.equal(takenCaseIds.has(caseId.id), false);

    const matchId = generateDemoMatchId(['MT-501', 'MT-502']);
    assert.match(matchId, /^MT-[1-9]\d{2,3}$/);
    assert.notEqual(matchId, 'MT-501');
    assert.notEqual(matchId, 'MT-502');

    const badgeId = generateDemoBadgeId(['DEMO-1000']);
    assert.match(badgeId, /^DEMO-[1-9]\d{3}$/);
    assert.notEqual(badgeId, 'DEMO-1000');

    const eventA = generateDemoEventId('up-log');
    const eventB = generateDemoEventId('up-log');
    assert.match(eventA, /^up-log-[0-9a-f-]{32,36}$/i);
    assert.notEqual(eventA, eventB);
  });

  it('fails closed if crypto.getRandomValues is unavailable', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    Object.defineProperty(globalThis, 'crypto', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    try {
      assert.throws(() => cryptoRandomInt(0, 10), /crypto\.getRandomValues/);
      assert.throws(() => generateDemoCaseId(), /crypto\.getRandomValues/);
      assert.throws(() => generateDemoEventId('evt'), /crypto\.getRandomValues/);
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, 'crypto', originalDescriptor);
      }
    }
  });
});

describe('FL-002J.6 dependency, TypeScript, and hygiene invariants', () => {
  it('reflects the updated FL-002J.8 RULES_VERSION after policy hardening', () => {
    assert.equal(RULES_VERSION, '2026-12-30.fl002j8.v1');
  });

  it('removes unused dependencies and eliminates duplicates/misplaced build plugins', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };

    const deps = new Set(Object.keys(pkg.dependencies));
    const devDeps = new Set(Object.keys(pkg.devDependencies));

    for (const removed of ['@google/genai', 'motion', 'dotenv', 'autoprefixer']) {
      assert.equal(deps.has(removed), false, `${removed} must not remain in dependencies`);
      assert.equal(devDeps.has(removed), false, `${removed} must not remain in devDependencies`);
    }

    for (const dep of deps) {
      assert.equal(devDeps.has(dep), false, `${dep} must not be duplicated across dependencies and devDependencies`);
    }

    for (const buildPkg of ['vite', '@vitejs/plugin-react', '@tailwindcss/vite', 'tailwindcss', 'typescript', 'esbuild']) {
      assert.equal(deps.has(buildPkg), false, `${buildPkg} must not be in runtime dependencies`);
      assert.equal(devDeps.has(buildPkg), true, `${buildPkg} must be in devDependencies`);
    }
  });

  it('enables TypeScript strict mode and removes blanket any/ts-ignore suppressions', () => {
    const tsconfig = JSON.parse(fs.readFileSync(path.resolve('tsconfig.json'), 'utf8')) as {
      compilerOptions: Record<string, unknown>;
    };
    assert.equal(tsconfig.compilerOptions.strict, true);
    assert.equal(tsconfig.compilerOptions.noUnusedLocals, true);
    assert.equal(tsconfig.compilerOptions.noUnusedParameters, true);
    assert.equal(tsconfig.compilerOptions.noImplicitReturns, true);
    assert.equal(tsconfig.compilerOptions.noFallthroughCasesInSwitch, true);

    const sourceFiles = [
      ...collectFiles(path.resolve('src'), ['.ts', '.tsx']),
      ...collectFiles(path.resolve('server'), ['.ts']),
      path.resolve('server.ts'),
    ];

    for (const file of sourceFiles) {
      const content = fs
        .readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert.equal(/\bMath\.random\s*\(/.test(content), false, `Math.random() found in ${file}`);
      assert.equal(/\bas\s+any\b/.test(content), false, `"as any" found in ${file}`);
      assert.equal(/:\s*any\b/.test(content), false, `": any" found in ${file}`);
      assert.equal(/@ts-(ignore|expect-error|nocheck)/.test(content), false, `TS suppression found in ${file}`);
    }
  });

  it('removes hardcoded admin credentials, simulated sessionStorage auth, and obsolete DTO fields', () => {
    const srcFiles = collectFiles(path.resolve('src'), ['.ts', '.tsx']);
    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(content.includes('HUMANITARIAN2026'), false, `hardcoded admin ID found in ${file}`);
      assert.equal(content.includes('securityKey'), false, `misleading securityKey field found in ${file}`);
      assert.equal(content.includes("sessionStorage.setItem('admin_authenticated'"), false, `simulated auth flag set in ${file}`);
      assert.equal(content.includes("sessionStorage.getItem('admin_authenticated'"), false, `simulated auth flag read in ${file}`);
      assert.equal(/\bDashboardStats\b/.test(content), false, `obsolete DashboardStats found in ${file}`);
      assert.equal(/\bphotoUrl\b/.test(content), false, `obsolete photoUrl found in ${file}`);
    }

    const envExample = fs.readFileSync(path.resolve('.env.example'), 'utf8');
    assert.equal(envExample.includes('GEMINI_API_KEY'), false);
  });
});
