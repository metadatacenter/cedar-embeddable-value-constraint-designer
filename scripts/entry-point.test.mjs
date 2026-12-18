import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const helper = pathToFileURL(join(import.meta.dirname, 'build-output.mjs')).href;
const run = (script) => execFileSync(process.execPath, [script], { encoding: 'utf8' }).trim();

test('a script knows it was run from a path with a space or through a symlink, and not when imported', () => {
  const directory = mkdtempSync(join(tmpdir(), 'cetp entry '));
  try {
    const script = join(directory, 'probe script.mjs');
    writeFileSync(
      script,
      `import { isEntryPoint } from ${JSON.stringify(helper)};\nconsole.log(isEntryPoint(import.meta.url));\n`,
    );
    const linked = join(directory, 'linked.mjs');
    symlinkSync(script, linked);
    const importer = join(directory, 'importer.mjs');
    writeFileSync(importer, `await import(${JSON.stringify(pathToFileURL(script).href)});\n`);
    assert.equal(run(script), 'true');
    assert.equal(run(linked), 'true');
    assert.equal(run(importer), 'false');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
