/**
 * Copy the tested bytes into `dist-npm/`, ready for `npm pack` or `npm publish`.
 *
 * Nothing here builds anything. The bundles it stages are the ones the size gate
 * measured and, in CI, the builds the browser check loaded — staging a freshly built
 * copy instead would publish bytes nothing had exercised.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { isEntryPoint } from './build-output.mjs';
import { TARGET, assertSourceBundles, expectedFiles } from './npm-package.mjs';

/**
 * Writes `files`, by their paths in the package, into `target` and nothing else.
 *
 * The folder is emptied first. A file an earlier build staged and this one no longer ships would
 * otherwise stay, and the package check that follows would refuse every staging until someone
 * deleted it by hand.
 */
export function stagePackage(target, files) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  for (const [name, bytes] of Object.entries(files)) {
    const file = join(target, name);
    // The declarations the public API reaches sit in a folder beside it.
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  }
}

if (isEntryPoint(import.meta.url)) {
  const { standalone, hostFonts } = assertSourceBundles();
  stagePackage(TARGET, expectedFiles());
  for (const [name, { manifest }] of [
    ['cedar-embeddable-value-constraint-designer.js', standalone],
    ['cedar-embeddable-value-constraint-designer.host-fonts.js', hostFonts],
  ]) {
    console.log(
      `  staged ${name}, ${manifest.bytes.toLocaleString('en-US')} bytes, to dist-npm/ (${manifest.sha256.slice(0, 12)}…)`,
    );
  }
}
