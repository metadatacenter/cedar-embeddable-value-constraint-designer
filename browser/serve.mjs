/**
 * A static server for the built bundle, and nothing more.
 *
 * The tests drive what ships rather than what `ng serve` assembles: a build that breaks the bundle
 * while leaving the dev server working is exactly the failure worth catching, and this session met
 * its cousin — a browser holding a stale bundle while the source was already fixed.
 *
 * Hand-written rather than a dependency, because twenty lines that serve four files are cheaper to
 * keep than a package to audit.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(
  fileURLToPath(new URL('../dist/cedar-embeddable-value-constraint-designer/browser/', import.meta.url)),
);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
};

createServer(async (request, response) => {
  let path;
  try {
    // An absolute path, so normalising it cannot climb above the root it is joined to.
    path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
  } catch {
    // A malformed escape rejected here, rather than failing the handler and with it the server.
    response.writeHead(400).end('bad request');
    return;
  }
  const file = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
  const target = resolve(root, file);
  if (target !== root && !target.startsWith(`${root}/`) && !target.startsWith(`${root}\\`)) {
    response.writeHead(404).end('not found');
    return;
  }
  try {
    const body = await readFile(target);
    // No caching: a test run straight after a rebuild must not be served the previous build.
    response.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(body);
  } catch {
    response.writeHead(404).end('not found');
  }
}).listen(Number(process.env.PORT ?? 4599));
