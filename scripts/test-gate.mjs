// Read-only checks overlap unit tests within the shared worker pool. Angular unit tests and dist
// share a build cache, so dist runs after checks unless the package phase already built it.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { availableParallelism, uptime } from 'node:os';

const budget = Number(
  process.env.CEDAR_TEST_WORKERS ?? Math.max(1, Math.min(8, Math.floor(availableParallelism() / 2))),
);
if (!Number.isInteger(budget) || budget < 1 || budget > 16) {
  throw new Error('CEDAR_TEST_WORKERS must be an integer between 1 and 16');
}
const mode = process.argv[2] ?? 'full';
if (!['full', 'prebuilt'].includes(mode)) throw new Error(`Unknown gate: ${mode}`);
const prebuilt = mode === 'prebuilt';
const buildWeight = Math.min(2, budget);
const checkNames = ['unit', 'lint', 'format', 'types', 'unicode', 'packaging'];
const stages = [
  { name: 'unit', script: 'test', weight: Math.max(1, budget - 3) },
  { name: 'lint', script: 'lint' },
  { name: 'format', script: 'format:check' },
  { name: 'types', script: 'typecheck' },
  { name: 'unicode', script: 'test:unicode' },
  { name: 'packaging', script: 'test:packaging' },
  ...(prebuilt ? [] : [{ name: 'dist', script: 'dist', weight: buildWeight, after: checkNames }]),
  {
    name: 'browser',
    script: 'test:browser:prebuilt',
    weight: budget,
    after: prebuilt ? checkNames : ['dist'],
  },
];
const cache = process.env.CEDAR_STAGE_CACHE_MODULE
  ? (await import(process.env.CEDAR_STAGE_CACHE_MODULE)).stageCache()
  : { reuse: () => false, save: () => {} };
const pending = [...stages];
const eligible = new Map();
const running = new Map();
const passed = new Set();
let used = 0;
let failed = false;
let retry = null;
const start = performance.now();

const pool = process.env.CEDAR_WORKER_POOL;
const poolSize = pool ? Number(readFileSync(join(pool, 'size'), 'utf8')) : 0;
const boot = Math.round(Date.now() / 1000 - uptime());
const held = new Set();
let ticket = null;

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

function holds(pid, started, since) {
  return Math.abs(started - boot) <= 60 && Date.now() - since <= 12 * 3600 * 1000 && alive(pid);
}

function first() {
  const queue = join(pool, 'queue');
  mkdirSync(queue, { recursive: true });
  for (const name of readdirSync(queue).sort()) {
    const [arrived, pid, started] = name.split('-').map(Number);
    if (holds(pid, started, arrived / 1e6)) return name;
    rmSync(join(queue, name), { force: true });
  }
  return null;
}

function claim(slot) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(slot);
    } catch (error) {
      if (error.code !== 'EEXIST' || !abandoned(slot)) return false;
      rmSync(slot, { recursive: true, force: true });
      continue;
    }
    writeFileSync(join(slot, 'owner'), `${process.pid} ${boot}\n`);
    held.add(slot);
    return true;
  }
  return false;
}

function abandoned(slot) {
  let taken;
  try {
    taken = statSync(slot).mtimeMs;
  } catch {
    return false;
  }
  let owner;
  try {
    owner = readFileSync(join(slot, 'owner'), 'utf8').trim().split(/\s+/).map(Number);
  } catch {
    return Date.now() - taken > 60_000;
  }
  return !holds(owner[0], owner[1] ?? boot, taken);
}

function give(slots) {
  for (const slot of slots) {
    rmSync(slot, { recursive: true, force: true });
    held.delete(slot);
  }
}

function canBackfill(head, want) {
  if (!head || want > 2) return false;
  let headWant, headMin;
  try {
    const parts = readFileSync(join(pool, 'queue', head), 'utf8')
      .trim()
      .split(/\s+/)
      .map(Number);
    [headWant, headMin] = parts;
  } catch {
    return false;
  }
  if (!Number.isInteger(headWant) || !Number.isInteger(headMin) || want > poolSize - headWant) return false;
  let free = 0;
  for (let index = 0; index < poolSize; index++) {
    const slot = join(pool, `slot-${index}`);
    try {
      statSync(slot);
      if (abandoned(slot)) free++;
    } catch {
      free++;
    }
  }
  return free >= want && free < headMin;
}
function take(weight) {
  if (!pool) return { count: weight, slots: [] };
  const want = Math.min(weight, poolSize);
  const minimum = Math.ceil(want / 2);
  if (!ticket) {
    const arrived = (BigInt(Date.now()) * 1000000n).toString().padStart(20, '0');
    ticket = `${arrived}-${process.pid}-${boot}-${Math.random().toString(16).slice(2, 10)}`;
    mkdirSync(join(pool, 'queue'), { recursive: true });
  }
  writeFileSync(join(pool, 'queue', ticket), `${want} ${minimum}\n`);
  const head = first();
  const backfilling = head !== ticket;
  if (backfilling && !canBackfill(head, want)) return null;
  const needed = backfilling ? want : minimum;
  const slots = [];
  for (let index = 0; index < poolSize && slots.length < want; index++) {
    const slot = join(pool, `slot-${index}`);
    if (claim(slot)) slots.push(slot);
  }
  if (slots.length < needed) {
    give(slots);
    return null;
  }
  rmSync(join(pool, 'queue', ticket), { force: true });
  ticket = null;
  return { count: slots.length, slots };
}
process.on('exit', () => {
  give([...held]);
  if (ticket) rmSync(join(pool, 'queue', ticket), { force: true });
});

function stop(signal) {
  failed = true;
  pending.length = 0;
  clearTimeout(retry);
  retry = null;
  for (const child of running.values()) {
    try {
      child.kill(signal);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  process.exitCode = signal === 'SIGINT' ? 130 : 143;
  if (running.size === 0) schedule();
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));

function schedule() {
  if (!failed) {
    for (const stage of [...pending]) {
      const weight = stage.weight ?? 1;
      if (!(stage.after ?? []).every((name) => passed.has(name))) continue;
      if (!eligible.has(stage.name)) eligible.set(stage.name, performance.now());
      if (used + weight > budget) continue;
      if (cache.reuse(stage)) {
        pending.splice(pending.indexOf(stage), 1);
        passed.add(stage.name);
        continue;
      }
      const workers = take(weight);
      if (!workers) {
        retry ??= setTimeout(() => {
          retry = null;
          schedule();
        }, 250);
        break;
      }
      pending.splice(pending.indexOf(stage), 1);
      used += weight;
      const began = performance.now();
      console.log(
        `[gate] allocation ${stage.name}: ${workers.count} workers, ${((began - eligible.get(stage.name)) / 1000).toFixed(2)}s queued`,
      );
      console.log(`[gate] start ${stage.name} (${workers.count}/${budget} workers)`);
      const child = spawn('npm', ['run', stage.script], {
        detached: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          CEDAR_STAGE_CACHE_MODULE: undefined,
          CEDAR_STAGE_CACHE: undefined,
          CEDAR_TASK_CACHE_CONFIG: undefined,
          CEDAR_TEST_WORKERS: String(workers.count),
          VITEST_MAX_WORKERS: String(workers.count),
          NG_BUILD_MAX_WORKERS: String(workers.count),
        },
      });
      running.set(stage.name, child);
      for (const stream of [child.stdout, child.stderr]) {
        stream.on('data', (data) => {
          cache.observe?.(stage, data);
          process.stdout.write(`[${stage.name}] ${data}`);
        });
      }
      child.on('error', (error) => {
        console.error(error);
        failed = true;
        process.exitCode = 1;
      });
      child.on('close', (code) => {
        running.delete(stage.name);
        give(workers.slots);
        used -= weight;
        const seconds = ((performance.now() - began) / 1000).toFixed(2);
        console.log(`[gate] ${stage.name}: exit ${code}, ${seconds}s`);
        if (code === 0) {
          cache.save(stage);
          passed.add(stage.name);
        } else {
          failed = true;
          process.exitCode ||= 1;
        }
        schedule();
      });
    }
  }
  if (running.size === 0 && retry === null) {
    if (!failed && pending.length) throw new Error('No runnable gate stages');
    console.log(`[gate] ${failed ? 'FAILED' : 'PASSED'} in ${((performance.now() - start) / 1000).toFixed(2)}s`);
  }
}
schedule();
