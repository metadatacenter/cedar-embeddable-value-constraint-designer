/**
 * Staging leaves the package folder holding what this build ships and nothing an earlier one did.
 * Tested here with stand-in files, because the packaging tests run before anything is built.
 */
import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { stagePackage } from './stage-npm-package.mjs';

/** Every file under `directory`, by its path from there. */
function listed(directory, from = directory) {
  return readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? listed(join(directory, entry.name), from) : [relative(from, join(directory, entry.name))],
    )
    .sort();
}

test('staging removes what an earlier build staged and writes what this one ships', () => {
  const root = mkdtempSync(join(tmpdir(), 'cevcd-stage-'));
  try {
    const target = join(root, 'dist-npm');
    mkdirSync(join(target, 'retired'), { recursive: true });
    writeFileSync(join(target, 'retired', 'old.d.ts'), 'export {};\n');
    writeFileSync(join(target, 'package.json'), '{"version":"0.0.1"}');
    stagePackage(target, {
      'package.json': '{"version":"0.0.2"}',
      'cedar-embeddable-value-constraint-designer.js': 'export {};\n',
      'search/search-types.d.ts': 'export type Hit = object;\n',
    });
    assert.deepEqual(listed(target), [
      'cedar-embeddable-value-constraint-designer.js',
      'package.json',
      join('search', 'search-types.d.ts'),
    ]);
    assert.equal(readFileSync(join(target, 'package.json'), 'utf8'), '{"version":"0.0.2"}');
    assert.equal(existsSync(join(target, 'retired')), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('staging into a folder that does not exist yet creates it', () => {
  const root = mkdtempSync(join(tmpdir(), 'cevcd-stage-'));
  try {
    const target = join(root, 'first', 'dist-npm');
    stagePackage(target, { 'license.txt': 'BSD-2-Clause\n' });
    assert.deepEqual(listed(target), ['license.txt']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
