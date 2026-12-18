import { expect, Page, Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Fixtures shaped like the terminology server's answers, and the plumbing to serve them.
 *
 * Written by hand rather than recorded, so each one is the smallest response that provokes the
 * behaviour under test. Where a number is real it is noted: the counts for "melanoma" and
 * "disease" are what the served catalog returns, because a fixture that flatters the component
 * proves nothing about the rows an author will actually read.
 */

export interface Recorded {
  readonly bodies: unknown[];
  readonly selections: unknown[];
}

/**
 * Answers the hierarchy call, which the picker makes when a row is marked.
 *
 * Its own stub because it is its own endpoint: leaving it unrouted made a marked row report that
 * the store holds no hierarchy, which is a real answer and not the one a test about marking means.
 */
export async function stubHierarchy(page: Page, reply: (query: URLSearchParams) => unknown): Promise<void> {
  await page.route('**/search/hierarchy*', async (route: Route) => {
    const query = new URL(route.request().url()).searchParams;
    const body = reply(query);
    if (body === null) {
      await route.fulfill({ status: 404, json: { message: 'no such term' } });
      return;
    }
    // A refusal the server explains, or a failure. The picker says different things about the two,
    // so a test needs to be able to provoke either without stubbing the whole endpoint again.
    if (isRefusal(body)) {
      await route.fulfill({ status: body.status, json: { message: body.message } });
      return;
    }
    await route.fulfill({ json: body as object });
  });
}

/** A status and the sentence the terminology server sends with it. */
export interface HierarchyRefusal {
  readonly status: number;
  readonly message: string;
}

function isRefusal(body: unknown): body is HierarchyRefusal {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as HierarchyRefusal).status === 'number' &&
    typeof (body as HierarchyRefusal).message === 'string'
  );
}

/** Serves a response per request, choosing by what the component asked for. */
export async function stubSearch(page: Page, reply: (body: SearchBody) => unknown): Promise<Recorded> {
  const recorded: { bodies: unknown[]; selections: unknown[] } = { bodies: [], selections: [] };
  await page.route('**/search/selections', async (route: Route) => {
    recorded.selections.push(route.request().postDataJSON());
    await route.fulfill({ status: 202, json: { accepted: true, queued: true } });
  });
  await page.route('**/search', async (route: Route) => {
    if (route.request().url().includes('/properties/search')) {
      await route.fulfill({ json: { totalCount: 0, request: { limit: 25, offset: 0 }, currentOffset: 0, items: [] } });
      return;
    }
    const body = route.request().postDataJSON() as SearchBody;
    recorded.bodies.push(body);
    await route.fulfill({ json: answer(reply(body), body) as object });
  });
  return recorded;
}

/**
 * A stub answers the page it was asked for, or it answers nothing.
 *
 * The picker appends what comes back and keeps asking until a page arrives short, so a stub that
 * returns its one fixture for every page would have the list append that fixture to itself. A
 * response whose results are not marked with the page requested is not an answer to that request.
 */
function answer(replied: unknown, body: SearchBody): unknown {
  const asked = pageOf(body);
  if (asked === 1) {
    return { query: body.query, ...(replied as object) };
  }
  const results = (replied as { results?: Record<string, { page?: number }> } | undefined)?.results ?? {};
  const matches = Object.values(results).some((result) => (result.page ?? 1) === asked);
  return matches ? { query: body.query, ...(replied as object) } : { query: body.query, sources: [], results: {} };
}

export interface SearchBody {
  readonly query: string;
  readonly types?: readonly string[];
  readonly sources?: readonly {
    readonly sourceSystem?: string;
    readonly sourceAcronym: string;
    readonly version?: { readonly id: string } | 'latest';
  }[];
  readonly limit?: number;
  readonly offset?: number;
  readonly includeVersions?: boolean;
  readonly ontologyOrder?: string;
}

/** The page a request asks for, from the offset and limit the picker sends. */
export function pageOf(body: { limit?: number; offset?: number }): number {
  return Math.floor((body.offset ?? 0) / (body.limit ?? 20)) + 1;
}

interface SourceOptions {
  readonly name?: string;
  readonly iri?: string;
  readonly versionCount?: number;
  readonly declaredVersion?: string;
  readonly served?: 'local' | 'proxied' | 'unavailable';
  readonly reason?: string;
  readonly versions?: readonly { id: string; declaredVersion?: string; effectiveDate?: string }[];
}

export function source(acronym: string, options: SourceOptions = {}): object {
  return {
    sourceSystem: 'bioportal',
    sourceAcronym: acronym,
    sourceName: options.name,
    sourceIri: options.iri,
    served: options.served ?? 'local',
    pinnable: (options.served ?? 'local') === 'local',
    version: options.declaredVersion ? { id: 'hash', declaredVersion: options.declaredVersion } : undefined,
    versionCount: options.versionCount,
    versions: options.versions,
    reason: options.reason,
  };
}

interface ClassOptions {
  readonly under?: string;
  readonly names?: readonly { label: string; language?: string }[];
  readonly obsolete?: boolean;
  readonly matched?: { label: string; language?: string };
  readonly descendantCount?: number;
  readonly definition?: string;
}

export function classHit(acronym: string, label: string, options: ClassOptions = {}): object {
  return {
    type: 'class',
    sourceSystem: 'bioportal',
    sourceAcronym: acronym,
    termIri: `http://${acronym.toLowerCase()}/${encodeURIComponent(label)}`,
    termType: 'class',
    termLabel: label,
    obsolete: options.obsolete ?? false,
    hasChildren: (options.descendantCount ?? 0) > 0,
    descendantCount: options.descendantCount ?? 0,
    matchType: options.matched ? 'synonym' : 'termLabel',
    matchedLabels: options.matched ? [options.matched] : undefined,
    path: options.under ? [{ termIri: `http://${acronym.toLowerCase()}/parent`, termLabel: options.under }] : undefined,
    names: options.names,
    definition: options.definition,
  };
}

export function branchHit(acronym: string, label: string, parent: string, descendants: number): object {
  return {
    type: 'branch',
    sourceSystem: 'bioportal',
    sourceAcronym: acronym,
    termBaseIri: `http://${acronym.toLowerCase()}/${encodeURIComponent(label)}/${encodeURIComponent(parent)}`,
    termBaseLabel: label,
    descendantCount: descendants,
    obsolete: false,
    matchType: 'termLabel',
    path: [{ termIri: `http://${acronym.toLowerCase()}/${encodeURIComponent(parent)}`, termLabel: parent }],
  };
}

export function ontologyHit(acronym: string, matchCount: number, byName: boolean): object {
  return {
    type: 'ontology',
    sourceSystem: 'bioportal',
    sourceAcronym: acronym,
    matchType: byName ? 'sourceName' : 'terms',
    matchCount,
  };
}

interface ResultsOptions {
  readonly totalCount?: number;
  readonly distinctLabelCount?: number;
  readonly distinctLabelCountCapped?: boolean;
  readonly page?: number;
}

export function results(collection: readonly object[], options: ResultsOptions = {}): object {
  return {
    totalCount: options.totalCount ?? collection.length,
    countCapped: false,
    distinctLabelCount: options.distinctLabelCount,
    distinctLabelCountCapped: options.distinctLabelCountCapped,
    page: options.page ?? 1,
    pageSize: 25,
    collection,
  };
}

/** Opens the host page and waits for the element to have rendered something. */
export async function openPicker(page: Page): Promise<void> {
  await page.goto('/?mode=constraint');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
}

/** Types a query and waits for the debounce and the reply. */
export async function search(page: Page, query: string): Promise<void> {
  const input = page.locator('cedar-embeddable-term-picker input[type=search]');
  if ((await input.inputValue()) !== query) {
    const answered = page.waitForResponse(
      (response) =>
        response.url().endsWith('/search') &&
        response.request().method() === 'POST' &&
        response.request().postDataJSON()?.query === query,
    );
    await input.fill(query);
    await answered;
  }
  await expect(page.locator('cedar-embeddable-term-picker .working')).toHaveClass(/\bidle\b/);
  await page.locator('cedar-embeddable-term-picker .tabs .badge').first().waitFor();
}

/**
 * Serves the host-fonts build in place of the default one, optionally on a host that registers the
 * CEDAR faces itself.
 *
 * The two builds emit the same `index.html` and stylesheet and differ only in `main.js`, so the
 * host-fonts build is served by answering that one request from its output. The faces the page
 * adds are the token package's two font partials, which its `fonts` export combines, so they are
 * the faces a real host registers.
 */
export async function useHostFontsBuild(page: Page, options: { readonly hostFaces: boolean }): Promise<void> {
  const main = fileURLToPath(
    new URL('../../dist/cedar-embeddable-value-constraint-designer-host-fonts/browser/main.js', import.meta.url),
  );
  await page.route('**/main.js', (route) =>
    route.fulfill({ path: main, contentType: 'text/javascript; charset=utf-8' }),
  );
  if (!options.hostFaces) {
    return;
  }
  const faces = [400, 500]
    .map((weight) =>
      readFileSync(
        new URL(
          `../../node_modules/@org.metadatacenter/cedar-design-tokens/scss/fonts/_roboto-${weight}.scss`,
          import.meta.url,
        ),
        'utf8',
      ),
    )
    .join('\n');
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('</head>', `<style>${faces}</style></head>`);
      await route.fulfill({ response, body });
    },
  );
}

/** Safari on macOS uses Option-Tab to include every control with its default keyboard settings. */
export function tabKey(page: Page, key = 'Tab'): string {
  return process.platform === 'darwin' && page.context().browser()?.browserType().name() === 'webkit'
    ? `Alt+${key}`
    : key;
}
