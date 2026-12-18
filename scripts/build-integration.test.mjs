/**
 * The integration modules are packaged only as built. A module edited after its build, or built
 * from sources or runtimes that have since changed, is refused rather than shipped under a manifest
 * that no longer describes it. The check runs here against a stand-in folder, because the packaging
 * tests run before anything is built.
 */
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { integrationFiles, integrationInputs } from './build-integration.mjs';

const module = 'export const picker = 1;\n';
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** A folder of integration files whose manifest says what `manifest` overrides of a true one. */
function built(manifest = {}, bytes = module) {
  const directory = mkdtempSync(join(tmpdir(), 'cetp-integration-'));
  const { source, runtimes } = integrationInputs();
  writeFileSync(join(directory, 'integration.mjs'), bytes);
  writeFileSync(join(directory, 'integration-licenses.txt'), 'licences\n');
  writeFileSync(
    join(directory, 'integration-manifest.json'),
    JSON.stringify({ source, runtimes, bytes: module.length, sha256: sha256(module), ...manifest }),
  );
  return directory;
}

function packaged(directory) {
  try {
    return Object.keys(integrationFiles(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('modules their manifest describes, built from the current inputs, are packaged', () => {
  assert.deepEqual(packaged(built()), ['integration.mjs', 'integration-manifest.json', 'integration-licenses.txt']);
});

test('a module edited after its build is refused', () => {
  assert.throws(() => packaged(built({}, 'export const picker = 2;\n')), /stale or modified/);
});

test('modules built from other sources or other runtimes are refused', () => {
  assert.throws(() => packaged(built({ source: sha256('earlier sources') })), /stale or modified/);
  assert.throws(() => packaged(built({ runtimes: { '@angular/core': { version: '0.0.0' } } })), /stale or modified/);
  assert.throws(() => packaged(built({ bytes: module.length + 1 })), /stale or modified/);
});
