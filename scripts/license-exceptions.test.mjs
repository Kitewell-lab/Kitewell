import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exceptionPackages } from './license-exceptions.mjs';

const entry = (overrides = {}) => ({
  package: '@scope/example@1.2.3',
  license: 'Example-1.0',
  reason: 'Reviewed for this version.',
  reviewed: '2026-12-31',
  ...overrides,
});

test('a policy without exceptions excludes nothing', () => {
  assert.deepEqual(exceptionPackages({ npmAllowed: ['MIT'] }), []);
});

test('a documented exception yields its exact name@version', () => {
  assert.deepEqual(
    exceptionPackages({ npmExceptions: [entry(), entry({ package: 'plain@0.4.0' })] }),
    ['@scope/example@1.2.3', 'plain@0.4.0'],
  );
});

test('an exception must pin one exact version', () => {
  for (const name of ['@scope/example', '@scope/example@1', '@scope/example@^1.2.3', '@scope/example@1.2.x', '@scope/example@latest', '', undefined]) {
    assert.throws(() => exceptionPackages({ npmExceptions: [entry({ package: name })] }), /exact name@version/);
  }
});

test('an exception must state license, reason and review date', () => {
  assert.throws(() => exceptionPackages({ npmExceptions: [entry({ license: '' })] }), /state the license/);
  assert.throws(() => exceptionPackages({ npmExceptions: [entry({ reason: ' ' })] }), /give a reason/);
  assert.throws(() => exceptionPackages({ npmExceptions: [entry({ reviewed: 'today' })] }), /reviewed date/);
});

test('duplicate and malformed exception lists are rejected', () => {
  assert.throws(() => exceptionPackages({ npmExceptions: [entry(), entry()] }), /duplicate/);
  assert.throws(() => exceptionPackages({ npmExceptions: {} }), /must be an array/);
});

test('the repository policy is valid', () => {
  const policy = JSON.parse(fs.readFileSync(new URL('../security/license-policy.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(exceptionPackages(policy)));
});
