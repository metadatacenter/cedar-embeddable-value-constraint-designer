import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

function gate(workers, fail = '', environment = {}, mode = 'full') {
  const directory = mkdtempSync(path.join(tmpdir(), 'cevcd-gate-'));
  const log = path.join(directory, 'events');
  writeFileSync(
    path.join(directory, 'npm'),
    `#!${process.execPath}
const fs = require('node:fs');
const script = process.argv[3];
const emit = event => fs.appendFileSync(process.env.GATE_LOG, JSON.stringify({event, script, workers: process.env.CEDAR_TEST_WORKERS})+'\\n');
emit('start');
const failing = process.env.GATE_FAIL === script;
setTimeout(() => {
  emit('end');
  process.exit(failing ? 7 : 0);
}, failing ? 10 : 40);
`,
    { mode: 0o755 },
  );
  try {
    const script = fileURLToPath(new URL('./test-gate.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [script, mode], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        CEDAR_TEST_WORKERS: String(workers),
        GATE_LOG: log,
        GATE_FAIL: fail,
        CEDAR_WORKER_POOL: undefined,
        CEDAR_STAGE_CACHE_MODULE: undefined,
        CEDAR_STAGE_CACHE: undefined,
        CEDAR_TASK_CACHE_CONFIG: undefined,
        ...environment,
      },
    });
    return {
      result,
      events: readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('full mode runs checks before dist and browser within budget', () => {
  const { result, events } = gate(8);
  assert.equal(result.status, 0, result.stderr);
  const finished = new Set();
  for (const event of events) {
    if (event.event === 'start') {
      if (event.script === 'dist') assert.equal(finished.size, 6);
      if (event.script === 'test:browser:prebuilt') {
        assert.ok(finished.has('dist'));
        assert.equal(event.workers, '8');
      }
    } else {
      finished.add(event.script);
    }
  }
  assert.equal(finished.size, 8);
});

test('prebuilt mode skips dist and runs browser with full budget after checks', () => {
  const pool = mkdtempSync(path.join(tmpdir(), 'cevcd-pool-'));
  writeFileSync(path.join(pool, 'size'), '4\n');
  try {
    const { result, events } = gate(8, '', { CEDAR_WORKER_POOL: pool }, 'prebuilt');
    assert.equal(result.status, 0, result.stderr);
    const finished = events.filter((e) => e.event === 'end').map((e) => e.script);
    assert.ok(!finished.includes('dist'));
    assert.equal(finished.length, 7);
    assert.deepEqual(
      readdirSync(pool).filter((n) => n.startsWith('slot-')),
      [],
    );
  } finally {
    rmSync(pool, { recursive: true, force: true });
  }
});

test('failure blocks dist and browser', () => {
  const { result, events } = gate(8, 'lint');
  assert.notEqual(result.status, 0);
  const starts = events.filter((e) => e.event === 'start').map((e) => e.script);
  assert.ok(!starts.includes('dist'));
  assert.ok(!starts.includes('test:browser:prebuilt'));
});
