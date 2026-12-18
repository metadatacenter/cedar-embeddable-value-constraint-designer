/**
 * Locate the built element in `dist/` and say how to turn it into one file.
 *
 * The single place that knows anything about builder output. The bundle step
 * reads it from here, and the size gate reads it through the bundle step, so a
 * change in what Angular emits is a change in one file.
 *
 * Angular's `application` builder emits an ES module graph: the entry and the
 * polyfills are separate modules whose top-level declarations are module-scoped
 * and are meant to stay that way. Concatenating them produces a file that loads
 * and then fails inside Angular, because two modules that never shared a scope
 * are suddenly sharing one. Each is flattened to its own IIFE instead.
 */
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Whether the module at `url` is the script Node was asked to run, rather than one imported.
 *
 * Comparing `import.meta.url` with `file://` and the argument fails whenever the path holds a
 * character a URL escapes, such as a space, or reaches the script through a symlink, because Node
 * reports the real path in the URL. The script then did nothing and exited 0, which a gate reads
 * as a pass.
 */
export function isEntryPoint(url) {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return realpathSync(invoked) === fileURLToPath(url);
  } catch {
    return false;
  }
}
export const DEFAULT_DIST = join(ROOT, 'dist/cedar-embeddable-value-constraint-designer');
/**
 * The `host-fonts` configuration's output, built by `npm run build:production` beside the default.
 * It differs from the default build only in its font registrar, which registers no faces.
 */
export const HOST_FONTS_DIST = join(ROOT, 'dist/cedar-embeddable-value-constraint-designer-host-fonts');

/**
 * Load order matters: the polyfills install globals the entry expects.
 *
 * The picker is zoneless and declares none, so there is normally one file here.
 * The role is still recognised, and still first, so adding polyfills to the build
 * is a change in `angular.json` rather than a change in two places.
 */
const ROLES = [
  { role: 'polyfills', pattern: /^polyfills(-[0-9A-Z]+)?\.js$/ },
  { role: 'entry', pattern: /^main(-[0-9A-Z]+)?\.js$/ },
];

/**
 * The builder nests output under `browser/`. Preferred when present, so a
 * half-cleaned `dist` cannot shadow the current build with an older flat one.
 */
function findOutputDir(dist) {
  if (!existsSync(dist)) {
    return null;
  }
  const nested = join(dist, 'browser');
  if (existsSync(nested) && readdirSync(nested).some((file) => file.endsWith('.js'))) {
    return nested;
  }
  return readdirSync(dist).some((file) => file.endsWith('.js')) ? dist : null;
}

export function resolveBuildOutput(dist = DEFAULT_DIST) {
  const dir = findOutputDir(dist);
  if (dir === null) {
    throw new Error(`no build output in ${dist}.\n  Run: npm run build:production`);
  }

  const files = readdirSync(dir);
  const inputs = [];
  for (const { role, pattern } of ROLES) {
    const match = files.find((file) => pattern.test(file));
    if (role === 'entry' && match === undefined) {
      throw new Error(`no entry point among ${files.join(', ')} in ${dir}.`);
    }
    if (match !== undefined) {
      inputs.push({ role, path: join(dir, match) });
    }
  }

  return { dir, inputs, entry: inputs.find((input) => input.role === 'entry').path };
}
