/**
 * The publish channel is derived from the version, so it cannot be lost by
 * forgetting a flag at the command line. That derivation is the thing worth a
 * test: getting it wrong publishes a development snapshot to public npmjs, which
 * is not an action anyone can take back.
 *
 * The package also carries two bundles, and the host-fonts one is refused if it
 * still declares a font face. The refusal is tested here against small stand-ins,
 * because the packaging tests run before anything is built.
 */
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import ts from 'typescript';
import { HOST_FONTS_MANIFEST, HOST_FONTS_OUT, MANIFEST, OUT } from './make-bundle.mjs';
import {
  assertHostFontsBundle,
  assertNoEmbeddedPackageMetadata,
  packageMetadata,
  publicDeclarations,
} from './npm-package.mjs';

test('a development snapshot goes to Nexus, under the CEDAR scope', () => {
  const metadata = packageMetadata({ version: '0.1.0-dev.20260829.abc1234', description: 'd' });

  assert.equal(metadata.name, '@org.metadatacenter/cedar-embeddable-value-constraint-designer');
  assert.equal(metadata.publishConfig.registry, 'https://nexus.bmir.stanford.edu/repository/npm-cedar/');
  assert.equal(metadata.publishConfig.tag, 'dev');
});

test('a release goes to the default registry, unscoped', () => {
  const metadata = packageMetadata({ version: '0.1.0', description: 'd' });

  assert.equal(metadata.name, 'cedar-embeddable-value-constraint-designer');
  assert.equal(metadata.publishConfig, undefined);
});

test('a release candidate that is not a dev snapshot is still a release', () => {
  assert.equal(
    packageMetadata({ version: '1.0.0-rc.1', description: 'd' }).name,
    'cedar-embeddable-value-constraint-designer',
  );
});

test('the package declares the licence the repository carries', () => {
  assert.equal(packageMetadata({ version: '0.1.0', description: 'd' }).license, 'BSD-2-Clause');
});

test('the declaration is what a host imports types from', () => {
  const metadata = packageMetadata({ version: '0.1.0', description: 'd' });

  assert.equal(metadata.types, 'cedar-embeddable-value-constraint-designer.d.ts');
  assert.deepEqual(metadata.sideEffects, [
    './cedar-embeddable-value-constraint-designer.js',
    './cedar-embeddable-value-constraint-designer.host-fonts.js',
  ]);
  assert.deepEqual(metadata.exports['.'], {
    types: './cedar-embeddable-value-constraint-designer.d.ts',
    default: './cedar-embeddable-value-constraint-designer.js',
  });
  assert.equal(
    metadata.exports['./cedar-embeddable-value-constraint-designer.js'],
    './cedar-embeddable-value-constraint-designer.js',
  );
  assert.equal(metadata.exports['./host-fonts'], './cedar-embeddable-value-constraint-designer.host-fonts.js');
  assert.equal(
    metadata.exports['./cedar-embeddable-value-constraint-designer.host-fonts.js'],
    './cedar-embeddable-value-constraint-designer.host-fonts.js',
  );
  assert.equal(metadata.exports['./integration'], './integration.mjs');
  assert.equal(metadata.exports['./integration.mjs'], './integration.mjs');
  assert.equal(metadata.exports['./package.json'], './package.json');
  assert.ok(metadata.files.includes('cedar-embeddable-value-constraint-designer.d.ts'));
  assert.ok(metadata.files.includes('license.txt'));
});

test('the package ships the host-fonts bundle and its manifest beside the default pair', () => {
  const { files } = packageMetadata({ version: '0.1.0', description: 'd' });

  for (const out of [OUT, HOST_FONTS_OUT, MANIFEST, HOST_FONTS_MANIFEST]) {
    assert.ok(files.includes(basename(out)), basename(out));
  }
});

/** A stand-in for the default bundle: the element, and one embedded face as the registrar writes it. */
const FACE = '@font-face{font-family:"CEDAR Roboto";font-weight:400;src:url(data:font/woff2;base64,d09GMgAB)}';
const ELEMENT = 'customElements.define("cedar-embeddable-term-picker",class extends HTMLElement{});';
const standalone = Buffer.from(`${ELEMENT}var s=${JSON.stringify(FACE)};`);

test('a host-fonts bundle that declares no face and is the smaller one is accepted', () => {
  assert.doesNotThrow(() => assertHostFontsBundle(standalone, Buffer.from(`${ELEMENT}var s="";`)));
});

test('a host-fonts bundle that still declares a face is refused', () => {
  assert.throws(
    () => assertHostFontsBundle(Buffer.concat([standalone, standalone]), standalone),
    /declares a font face/,
  );
});

test('a host-fonts bundle no smaller than the default one is refused', () => {
  const padded = Buffer.from(ELEMENT.padEnd(standalone.length));

  assert.throws(() => assertHostFontsBundle(standalone, padded), /no smaller/);
});

test('a bundle that embeds only the version string is accepted', () => {
  const clean = Buffer.from(`${ELEMENT}var v="1.0.4";`);
  assert.doesNotThrow(() => assertNoEmbeddedPackageMetadata(clean, 'standalone', '1.0.4'));
});

test('a bundle that embeds package.json metadata or repeats the version is refused', () => {
  assert.throws(
    () => assertNoEmbeddedPackageMetadata(Buffer.from('var p={allowScripts:{}};'), 'standalone', '1.0.4'),
    /embeds package\.json metadata/,
  );
  assert.throws(
    () => assertNoEmbeddedPackageMetadata(Buffer.from('var a="1.0.4",b="1.0.4";'), 'standalone', '1.0.4'),
    /reports version 1\.0\.4 2 times/,
  );
});

test('source files import only named version from package.json', () => {
  const srcRoot = resolve(fileURLToPath(new URL('..', import.meta.url)), 'src');
  const walk = (dir) =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
  const violations = [];
  for (const file of walk(srcRoot).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))) {
    const sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    for (const stmt of sf.statements) {
      if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
      const spec = stmt.moduleSpecifier.text;
      if (!spec.endsWith('/package.json') && spec !== 'package.json') continue;
      const clause = stmt.importClause;
      const bindings = clause?.namedBindings;
      const ok =
        clause &&
        !clause.name &&
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length === 1 &&
        (bindings.elements[0].propertyName?.text ?? bindings.elements[0].name.text) === 'version';
      if (!ok) violations.push(relative(srcRoot, file));
    }
  }
  assert.deepEqual(violations, []);
});

/** Declarations as the public build would emit them, in a directory of their own. */
function declarations(files) {
  const root = mkdtempSync(join(tmpdir(), 'cevcd-types-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

test('the package carries every declaration the public API reaches, and nothing it does not', () => {
  const root = declarations({
    'cevcd-public-api.d.ts': "export type { Hit } from './search/search-types';\n/** Read from 'nowhere'. */\n",
    'search/search-types.d.ts':
      "import type { Links } from './links';\nexport type Hit = { links?: Links; kind?: import('./kinds').Kind };\n",
    'search/links.d.ts': 'export interface Links { readonly icon?: string }\n',
    'search/kinds.d.ts': "export type Kind = 'class';\n",
    'search/generated/left-over.d.ts': 'export type Old = string;\n',
  });
  try {
    assert.deepEqual(Object.keys(publicDeclarations(root)).sort(), [
      'cedar-embeddable-value-constraint-designer.d.ts',
      'search/kinds.d.ts',
      'search/links.d.ts',
      'search/search-types.d.ts',
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a declaration that imports a package is refused, since the package depends on none', () => {
  const root = declarations({
    'cevcd-public-api.d.ts': "export type { Hit } from './search/search-types';\n",
    'search/search-types.d.ts':
      "import type { ConstraintLinks } from 'cedar-model-typescript-library';\nexport type Hit = { links?: ConstraintLinks };\n",
  });
  try {
    assert.throws(() => publicDeclarations(root), /search\/search-types\.d\.ts imports cedar-model-typescript-library/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a declaration that names one the public build did not emit is refused', () => {
  const root = declarations({ 'cevcd-public-api.d.ts': "export type { Hit } from './search/search-types';\n" });
  try {
    assert.throws(
      () => publicDeclarations(root),
      /name search\/search-types\.d\.ts, which the public build did not emit/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
