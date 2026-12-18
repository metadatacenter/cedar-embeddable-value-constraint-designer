/**
 * The model library may cross from its public package to a development one, or back, only when the
 * two run the same code under the same resolver metadata. The identity that decides it leaves out
 * the package's name, version and registry, and nothing else.
 */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { modelRuntimeSha256 } from './model-runtime.mjs';

const metadata = {
  name: 'cedar-model-typescript-library',
  version: '1.4.0',
  type: 'module',
  exports: { '.': './esm/index.js', './policy': './esm/policy.js' },
};

/** A package folder holding `metadata` as its package.json and `files` under its code folder. */
function library(root, name, packageJson, files, code = 'esm') {
  const dir = join(root, name);
  mkdirSync(join(dir, code), { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify(packageJson));
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, code, file), text);
  return dir;
}

function withLibraries(check) {
  const root = mkdtempSync(join(tmpdir(), 'cetp-model-runtime-'));
  try {
    check((name, packageJson, files, code) => library(root, name, packageJson, files, code));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const code = { 'index.js': 'export const model = 1;\n', 'policy.js': 'export const policy = 1;\n' };

test('the public package and a development one with the same code and metadata are one runtime', () => {
  withLibraries((make) => {
    const published = make('public', metadata, code);
    const development = make(
      'development',
      {
        exports: metadata.exports,
        type: 'module',
        name: '@org.metadatacenter/cedar-model-typescript-library',
        version: '1.4.1-dev.20261207.abc1234',
        publishConfig: { registry: 'https://nexus.example/repository/npm-cedar/', tag: 'dev' },
      },
      code,
    );
    assert.equal(modelRuntimeSha256(published), modelRuntimeSha256(development));
  });
});

test('different code, resolver metadata or file names make a different runtime', () => {
  withLibraries((make) => {
    const runtime = modelRuntimeSha256(make('base', metadata, code));
    const variants = [
      make('code', metadata, { ...code, 'policy.js': 'export const policy = 2;\n' }),
      make('exports', { ...metadata, exports: { '.': './esm/index.js' } }, code),
      make('kind', { ...metadata, type: 'commonjs' }, code),
      make('renamed', metadata, { 'index.js': code['index.js'], 'rules.js': code['policy.js'] }),
    ];
    for (const variant of variants) assert.notEqual(modelRuntimeSha256(variant), runtime, variant);
  });
});

test('a package without an esm folder is identified by the folder its module field names', () => {
  withLibraries((make) => {
    const flat = { ...metadata, module: 'lib' };
    const runtime = modelRuntimeSha256(make('flat', flat, code, 'lib'));
    assert.notEqual(modelRuntimeSha256(make('flat-changed', flat, { 'index.js': 'changed\n' }, 'lib')), runtime);
    assert.equal(modelRuntimeSha256(make('flat-again', flat, code, 'lib')), runtime);
  });
});

test('a package without esm or module falls back to its exports entry', () => {
  withLibraries((make) => {
    const exported = {
      name: 'cedar-model-typescript-library',
      version: '1.4.0',
      type: 'module',
      exports: { '.': { import: './dist/index.js' } },
    };
    const runtime = modelRuntimeSha256(make('exp', exported, code, 'dist'));
    assert.notEqual(modelRuntimeSha256(make('exp-changed', exported, { 'index.js': 'changed\n' }, 'dist')), runtime);
  });
});
