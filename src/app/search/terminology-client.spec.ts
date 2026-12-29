import { afterEach, expect, it, vi } from 'vitest';
import { Message, messageOf, phrase } from '../i18n/localization';
import { TerminologyClient } from './terminology-client';
import { at } from '../../testing/at';

function configured(base = '/'): TerminologyClient {
  const client = new TerminologyClient();
  client.setBaseUrl(base);
  return client;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('searches properties locally with the requested ontology pin and merges them with classes', async () => {
  const fetcher = vi.fn(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.endsWith('/properties/search')
            ? {
                totalCount: 1,
                request: { limit: 25, offset: 0 },
                currentOffset: 0,
                items: [
                  {
                    sourceAcronym: 'RO',
                    versionId: 'pin',
                    property: { iri: 'urn:part', label: 'part of', kind: 'object', obsolete: false, hasChildren: true },
                  },
                ],
              }
            : { query: 'part', sources: [], results: { class: { totalCount: 0, collection: [] } } },
        ),
        { status: 200 },
      ),
  );
  vi.stubGlobal('fetch', fetcher);
  const client = configured();
  client.setBaseUrl('https://local.example/');
  const result = await client.search({
    query: 'part',
    types: ['class', 'property'],
    sources: [{ sourceAcronym: 'RO', version: { id: 'pin' } }],
  });
  expect(result.results.property?.collection[0]).toMatchObject({
    type: 'property',
    propertyKind: 'object',
    versionId: 'pin',
  });
  expect(result.results.class).toBeDefined();
  expect(fetcher).toHaveBeenCalledWith(
    'https://local.example/properties/search',
    expect.objectContaining({ body: expect.stringContaining('"versionId":"pin"') }),
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it('does not call class search when only properties are enabled and reports extraction refusals', async () => {
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ message: 'Properties were not extracted' }), { status: 503 }),
  );
  vi.stubGlobal('fetch', fetcher);
  await expect(configured().search({ query: 'part', types: ['property'] })).rejects.toThrow(
    'Properties were not extracted',
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0]).toEqual(expect.arrayContaining(['/properties/search']));
});

it('keeps class results when a historical snapshot has no extracted properties', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.includes('/properties/')
        ? new Response(JSON.stringify({ message: 'Properties were not extracted' }), { status: 503 })
        : new Response(
            JSON.stringify({
              query: 'part',
              sources: [],
              results: {
                class: {
                  totalCount: 1,
                  collection: [
                    {
                      type: 'class',
                      termIri: 'urn:old',
                      termLabel: 'Old',
                      sourceSystem: 'bioportal',
                      sourceAcronym: 'TEST',
                    },
                  ],
                },
              },
            }),
            { status: 200 },
          ),
    ),
  );
  const result = await configured().search({ query: 'part', types: ['class', 'property'] });
  expect(result.results.class?.collection).toHaveLength(1);
  expect(result.errors?.property).toBe('Properties were not extracted');
});

it('asks for a page by limit and offset, never by page number', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ query: 'x', sources: [], results: {} }), { status: 200 });
    }),
  );
  const client = configured();
  client.setBaseUrl('https://local.example/');

  await client.search({ query: 'x', types: ['class'], pageSize: 25 });
  await client.search({ query: 'x', types: ['class'], page: 3, pageSize: 25 });
  await client.search({ query: 'x', types: ['class'], page: 2 });

  expect(bodies[0]).toMatchObject({ limit: 25 });
  expect(bodies[0]).not.toHaveProperty('offset');
  expect(bodies[1]).toMatchObject({ limit: 25, offset: 50 });
  // A page of no stated size is counted in the picker's own page size, and says so: the server's
  // default is larger, and an offset of twenty into pages of a hundred would repeat most of page one.
  expect(bodies[2]).toMatchObject({ limit: 20, offset: 20 });
  for (const body of bodies) {
    expect(body).not.toHaveProperty('page');
    expect(body).not.toHaveProperty('pageSize');
  }
});

it('searches each source at the system and release it names', async () => {
  // The server reads `sourceSystem`, `sourceAcronym` and `version` from each entry. A pin that does
  // not reach it is a search at latest, whose rows belong to another release than the field's.
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify({ query: 'melanoma', sources: [], results: {} }), { status: 200 });
    }),
  );
  const client = configured();
  client.setBaseUrl('https://local.example/');
  const sources = [
    { sourceSystem: 'bioportal', sourceAcronym: 'DOID', version: { id: 'hash-2025' } },
    { sourceAcronym: 'NCIT', version: 'latest' as const },
    { sourceSystem: 'agroportal', sourceAcronym: 'AGROVOC' },
  ];

  await client.search({ query: 'melanoma', types: ['class', 'branch'], sources, lang: 'hu', pageSize: 25 });

  expect(sent).toHaveLength(1);
  expect(at(sent, 0).url).toBe('https://local.example/search');
  expect(at(sent, 0).init?.method).toBe('POST');
  expect(JSON.parse(String(at(sent, 0).init?.body))).toEqual({
    query: 'melanoma',
    types: ['class', 'branch'],
    sources: [
      { sourceSystem: 'bioportal', sourceAcronym: 'DOID', version: { id: 'hash-2025' } },
      { sourceAcronym: 'NCIT', version: 'latest' },
      { sourceSystem: 'agroportal', sourceAcronym: 'AGROVOC' },
    ],
    lang: 'hu',
    limit: 25,
  });
});

it('shows the kinds it knows when the server answers one it does not', async () => {
  const term = { type: 'class', sourceSystem: 'bioportal', sourceAcronym: 'DOID', termIri: 'urn:m', termLabel: 'm' };
  const individual = { type: 'individual', sourceSystem: 'bioportal', sourceAcronym: 'DOID', iri: 'urn:i' };
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            query: 'm',
            sources: [],
            results: {
              class: { totalCount: 1, countCapped: false, page: 1, pageSize: 20, collection: [term] },
              individual: { totalCount: 1, collection: [individual] },
            },
          }),
          { status: 200 },
        ),
    ),
  );

  const answer = await configured().search({ query: 'm', types: ['class'] });

  expect(answer.results.class?.collection).toEqual([term]);
  expect(Object.keys(answer.results)).toEqual(['class']);
});

it('still refuses an answer whose known kind is malformed', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            query: 'm',
            sources: [],
            results: { class: { totalCount: 1, collection: [{ type: 'class', termIri: 'urn:m' }] } },
          }),
          { status: 200 },
        ),
    ),
  );

  const failure = await configured()
    .search({ query: 'm', types: ['class'] })
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(messageOf(failure, phrase('errors.searchFailed'))).toEqual(phrase('errors.invalidResponse'));
});

it('pages a property search by offset too', async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ totalCount: 30, request: { limit: 25, offset: 25 }, currentOffset: 25, items: [] }),
        { status: 200 },
      );
    }),
  );
  const client = configured();
  client.setBaseUrl('https://local.example/');

  const answer = await client.search({ query: 'part', types: ['property'], page: 2, pageSize: 25 });

  expect(bodies[0]).toMatchObject({ query: 'part', limit: 25, offset: 25 });
  expect(bodies[0]).not.toHaveProperty('page');
  expect(answer.results.property).toMatchObject({ totalCount: 30, page: 2, pageSize: 25 });
});

it('asks for a page within a field by limit and offset, and reads the page from the answered window', async () => {
  const bodies: Record<string, unknown>[] = [];
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(url);
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({ totalCount: 60, request: { limit: 25, offset: 50 }, currentOffset: 50, collection: [] }),
        { status: 200 },
      );
    }),
  );
  const client = configured();
  client.setBaseUrl('https://local.example/');

  const answer = await client.searchWithin(
    { query: 'asthma', types: ['class'], page: 3, pageSize: 25 },
    { constraints: [{ sourceType: 'ontology', ontologyId: 'HP' }], actions: [] },
  );

  expect(urls[0]).toMatch(/bioportal\/integrated-search$/);
  expect(bodies[0]).toMatchObject({ limit: 25, offset: 50 });
  expect(bodies[0]).not.toHaveProperty('page');
  expect(bodies[0]).not.toHaveProperty('pageSize');
  expect(answer.results.class).toMatchObject({ totalCount: 60, page: 3, pageSize: 25 });
});

it("works out each kind's page from the limit and offset it was served at", async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            query: 'x',
            sources: [],
            results: {
              class: {
                totalCount: 120,
                countCapped: false,
                request: { limit: 25, offset: 50 },
                currentOffset: 50,
                collection: [],
              },
            },
          }),
          { status: 200 },
        ),
    ),
  );
  const client = configured();
  client.setBaseUrl('https://local.example/');

  const answer = await client.search({ query: 'x', types: ['class'], page: 3, pageSize: 25 });

  expect(answer.results.class).toMatchObject({ page: 3, pageSize: 25, totalCount: 120 });
});

/** Records every request and answers each with `answer`, so a test can read what was asked. */
function recorder(answer: (url: string) => unknown = () => ({ query: 'q', sources: [], results: {} })) {
  const sent: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      sent.push({ url, init });
      return new Response(JSON.stringify(answer(url)), { status: 200 });
    }),
  );
  return sent;
}

it('hangs its routes off the base a host names and fails closed when unset or cleared', async () => {
  const sent = recorder((url) =>
    url.endsWith('integrated-search') ? { totalCount: 0, collection: [] } : { query: 'q', sources: [], results: {} },
  );
  const client = new TerminologyClient();
  const unconfigured = await client.search({ query: 'q', types: ['class'] }).catch((error: unknown) => error);
  expect(messageOf(unconfigured, phrase('errors.searchFailed'))).toEqual(phrase('errors.terminologyNotConfigured'));
  expect(await client.hierarchy('DOID', 'urn:DOID_4')).toEqual({
    kind: 'failed',
    reason: phrase('errors.terminologyNotConfigured'),
  });
  expect(sent).toHaveLength(0);

  client.setBaseUrl('/');
  await client.search({ query: 'q', types: ['class'] });
  client.setBaseUrl('https://terms.example/api');
  await client.search({ query: 'q', types: ['class'] });
  client.setBaseUrl('https://terms.example/api/');
  await client.searchWithin({ query: 'q' }, { constraints: [], actions: [] });
  client.setBaseUrl(null);
  const cleared = await client.search({ query: 'q', types: ['class'] }).catch((error: unknown) => error);
  expect(messageOf(cleared, phrase('errors.searchFailed'))).toEqual(phrase('errors.terminologyNotConfigured'));
  expect(sent.map((request) => request.url)).toEqual([
    '/search',
    'https://terms.example/api/search',
    'https://terms.example/api/bioportal/integrated-search',
  ]);
  expect(at(sent, 0).init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
});

it('searches every kind but properties when it is not told which, and asks nothing for no kinds', async () => {
  const sent = recorder();
  const client = configured();
  await client.search({ query: 'q' });
  expect(sent.map((request) => request.url)).toEqual(['/search']);
  expect(JSON.parse(String(at(sent, 0).init?.body))).not.toHaveProperty('types');
  expect(await client.search({ query: 'q', types: [] })).toEqual({ query: 'q', sources: [], results: {} });
  expect(sent).toHaveLength(1);
});

it('sends the search options it is given, and the page size it asks for', async () => {
  const sent = recorder();
  await configured().search({
    query: 'melanoma',
    types: ['ontology'],
    includeVersions: true,
    ontologyOrder: 'matches',
    page: 1,
  });
  expect(JSON.parse(String(at(sent, 0).init?.body))).toEqual({
    query: 'melanoma',
    types: ['ontology'],
    includeVersions: true,
    ontologyOrder: 'matches',
    limit: 20,
  });
});

it('asks for the first page within a field at offset zero, twenty terms unless told otherwise', async () => {
  const sent = recorder(() => ({ totalCount: 0, collection: [] }));
  const answer = await configured().searchWithin({ query: 'q' }, { constraints: [], actions: [] });
  expect(JSON.parse(String(at(sent, 0).init?.body))).toMatchObject({ limit: 20, offset: 0 });
  expect(answer.results.class).toMatchObject({ page: 1, pageSize: 20 });
});

it('refuses a field search answer that is not one', async () => {
  recorder(() => ({ collection: [] }));
  const failure = await configured()
    .searchWithin({ query: 'q' }, { constraints: [], actions: [] })
    .catch((error: unknown) => error);
  expect(messageOf(failure, phrase('errors.searchFailed'))).toEqual(phrase('errors.invalidResponse'));
});

it("states a property search's sources by acronym and the release each pins", async () => {
  const sent = recorder(() => ({ totalCount: 0, items: [] }));
  const answer = await configured().search({
    query: 'part',
    types: ['property'],
    sources: [
      { sourceAcronym: 'RO', version: { id: 'pin' } },
      { sourceAcronym: 'BFO', version: 'latest' },
    ],
  });
  expect(sent.map((request) => request.url)).toEqual(['/properties/search']);
  expect(JSON.parse(String(at(sent, 0).init?.body))).toEqual({
    query: 'part',
    limit: 20,
    sources: [{ sourceAcronym: 'RO', versionId: 'pin' }, { sourceAcronym: 'BFO' }],
  });
  expect(answer.results.property).toMatchObject({ page: 1, pageSize: 20, totalCount: 0, countCapped: false });
});

it("reads a property search's page from the window it asked for when the server states none", async () => {
  recorder(() => ({ totalCount: 80, items: [] }));
  const answer = await configured().search({ query: 'part', types: ['property'], page: 3, pageSize: 10 });
  expect(answer.results.property).toMatchObject({ page: 3, pageSize: 10 });
});

it('reads each property a search found as a hit of the release it was found in', async () => {
  recorder(() => ({
    totalCount: 1,
    items: [
      {
        sourceAcronym: 'RO',
        versionId: 'pin',
        property: { iri: 'urn:part', label: 'part of', kind: 'annotation', obsolete: true, hasChildren: false },
      },
    ],
  }));
  const answer = await configured().search({ query: 'part', types: ['property'] });
  expect(answer.results.property?.collection).toEqual([
    {
      type: 'property',
      sourceSystem: 'bioportal',
      sourceAcronym: 'RO',
      versionId: 'pin',
      termIri: 'urn:part',
      termLabel: 'part of',
      propertyKind: 'annotation',
      obsolete: true,
      hasChildren: false,
    },
  ]);
});

it('fails a combined search when the property search fails after it was cancelled', async () => {
  const controller = new AbortController();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/properties/search')) {
        controller.abort();
        return new Response(JSON.stringify({ message: 'gone' }), { status: 500 });
      }
      return new Response(JSON.stringify({ query: 'q', sources: [], results: {} }), { status: 200 });
    }),
  );
  await expect(configured().search({ query: 'q', types: ['class', 'property'] }, controller.signal)).rejects.toThrow(
    'gone',
  );
});

/** A property a search found, and where it sits: a tree the property routes could serve for it. */
const partHit = {
  type: 'property',
  sourceSystem: 'bioportal',
  sourceAcronym: 'RO',
  versionId: 'pin',
  termIri: 'urn:part',
  termLabel: 'part of',
  propertyKind: 'object',
  obsolete: false,
  hasChildren: true,
} as const;
const partTree = {
  selected: {
    sourceAcronym: 'RO',
    versionId: 'pin',
    property: {
      iri: 'urn:part',
      kind: 'object',
      label: 'part of',
      obsolete: false,
      parents: ['urn:overlaps'],
      literals: [{ predicate: 'http://purl.obolibrary.org/obo/IAO_0000115', lang: null, value: 'a core relation' }],
    },
  },
  ancestors: [{ iri: 'urn:overlaps', kind: 'object', label: 'overlaps', obsolete: false, parents: [], literals: [] }],
  children: [{ iri: 'urn:member', kind: 'object', label: 'member part of', obsolete: false, hasChildren: false }],
  currentOffset: 0,
};

it('reads property trees, a stated page of children at a time, and releases from the property routes', async () => {
  const sent = recorder((url) => (url.includes('/versions') ? [] : partTree));
  const client = configured();
  client.setBaseUrl('https://terms.example/');
  await client.propertyHierarchy(partHit, undefined, 50);
  await client.propertyVersions('RO');
  expect(sent.map((request) => request.url)).toEqual([
    'https://terms.example/properties/hierarchy?source_acronym=RO&version_id=pin&property_iri=urn%3Apart&kind=object&offset=50&limit=50',
    'https://terms.example/properties/versions?source_acronym=RO',
  ]);
});

/** What a property route's answer turns into: the answer, or the message the detail shows. */
async function outcome<T>(asked: Promise<T>): Promise<T | Message> {
  return asked.then(
    (answer) => answer,
    (error: unknown) => messageOf(error, phrase('errors.propertyUnreadable')),
  );
}
const unusable = phrase('errors.invalidResponse');

it('refuses a property tree it cannot show, or one about another property', async () => {
  const property = partTree.selected.property;
  const trees: unknown[] = [
    null,
    [],
    { ...partTree, selected: undefined },
    { ...partTree, selected: { ...partTree.selected, property: { ...property, iri: 'urn:other' } } },
    { ...partTree, selected: { ...partTree.selected, sourceAcronym: 'GO' } },
    { ...partTree, selected: { ...partTree.selected, property: { ...property, kind: 'class' } } },
    { ...partTree, selected: { ...partTree.selected, property: { ...property, parents: [7] } } },
    { ...partTree, selected: { ...partTree.selected, property: { ...property, literals: [{ predicate: 'p' }] } } },
    { ...partTree, ancestors: [{ iri: 'urn:overlaps', label: 'overlaps' }] },
    { ...partTree, children: [{ ...partTree.children[0], label: null }] },
    { ...partTree, children: [{ ...partTree.children[0], iri: 7 }] },
    { ...partTree, children: undefined },
    { ...partTree, currentOffset: -1 },
  ];
  for (const tree of trees) {
    recorder(() => tree);
    expect(await outcome(configured().propertyHierarchy(partHit))).toEqual(unusable);
  }
  recorder(() => partTree);
  expect(await outcome(configured().propertyHierarchy(partHit))).toEqual({ ...partTree, offset: 0 });
  // A child whose address is no identifier is shown beside the others, and refused when picked.
  const unnamed = { ...partTree, children: [{ ...partTree.children[0], iri: 'http://example.org/part of' }] };
  recorder(() => unnamed);
  expect(await outcome(configured().propertyHierarchy(partHit))).toEqual({ ...unnamed, offset: 0 });
});

it('refuses a property search whose page it cannot read, rather than showing part of it', async () => {
  const found = {
    sourceAcronym: 'RO',
    versionId: 'pin',
    property: { iri: 'urn:part', label: 'part of', kind: 'object', obsolete: false, hasChildren: false },
  };
  const pages: unknown[] = [
    { items: [found] },
    { totalCount: 1 },
    { totalCount: 1, items: [{ ...found, versionId: undefined }] },
    { totalCount: 1, items: [{ ...found, property: { ...found.property, hasChildren: 'no' } }] },
    { totalCount: 1, items: [found], currentOffset: 'first' },
    { totalCount: 1, items: [found], request: { limit: -5 } },
  ];
  for (const page of pages) {
    recorder(() => page);
    expect(await outcome(configured().search({ query: 'part', types: ['property'] }))).toEqual(unusable);
  }
});

it("reads a source's property releases, leaving out a label the server wrote as null", async () => {
  recorder(() => [
    { id: 'pin', declaredVersion: null, effectiveDate: '2026-11-01', propertiesAvailable: true },
    { id: 'old', declaredVersion: 'v1', effectiveDate: null, propertiesAvailable: false },
  ]);
  expect(await configured().propertyVersions('RO')).toEqual([
    { id: 'pin', effectiveDate: '2026-11-01', propertiesAvailable: true },
    { id: 'old', declaredVersion: 'v1', propertiesAvailable: false },
  ]);
  for (const releases of [{}, [{ declaredVersion: 'v1', propertiesAvailable: true }], [{ id: 'pin' }]]) {
    recorder(() => releases);
    expect(await outcome(configured().propertyVersions('RO'))).toEqual(unusable);
  }
});

it('asks for a term tree by source and IRI, adding a release, an offset and a kind only when given', async () => {
  const sent = recorder((url) => ({
    sourceAcronym: 'DOID',
    termIri: url.includes('DOID_4') ? 'urn:DOID_4' : 'other',
    termLabel: 'disease',
    totalCount: 0,
  }));
  const client = configured();
  expect(await client.hierarchy('DOID', 'urn:DOID_4')).toMatchObject({ kind: 'found' });
  await client.hierarchy('DOID', 'urn:DOID_4', 'pin', undefined, 50, 'valueSet');
  await client.hierarchy('DOID', 'urn:DOID_4', '', undefined, 0);
  expect(sent.map((request) => request.url)).toEqual([
    '/search/hierarchy?source_acronym=DOID&term_iri=urn%3ADOID_4',
    '/search/hierarchy?source_acronym=DOID&term_iri=urn%3ADOID_4&version_id=pin&offset=50&kind=valueSet',
    '/search/hierarchy?source_acronym=DOID&term_iri=urn%3ADOID_4',
  ]);
});

it('refuses a term tree that is about another term', async () => {
  recorder(() => ({ sourceAcronym: 'DOID', termIri: 'urn:other', termLabel: 'other', totalCount: 0 }));
  expect(await configured().hierarchy('DOID', 'urn:DOID_4')).toEqual({
    kind: 'failed',
    reason: phrase('errors.invalidResponse'),
  });
});

it("says a term is not held in the store's own words, and in the picker's where the store gives none", async () => {
  const answers = [{ message: 'Not in release 2020-01-01' }, { message: '' }, 'not an object'];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(answers.shift()), { status: 404 })),
  );
  const client = configured();
  expect(await client.hierarchy('ICO', 'urn:t')).toEqual({ kind: 'absent', reason: 'Not in release 2020-01-01' });
  const fallback = { kind: 'absent', reason: phrase('errors.termNotHeld', { iri: 'urn:t', acronym: 'ICO' }) };
  expect(await client.hierarchy('ICO', 'urn:t')).toEqual(fallback);
  expect(await client.hierarchy('ICO', 'urn:t')).toEqual(fallback);
});

it('asks the class part of a combined search for the other kinds, and a property-only search names no sources', async () => {
  const sent = recorder((url) =>
    url.endsWith('/properties/search')
      ? { totalCount: 0, items: [] }
      : { query: 'q', sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID' }], results: {} },
  );
  const client = configured();
  const combined = await client.search({ query: 'part', types: ['class', 'branch', 'property'], lang: 'hu' });
  const classPart = sent.find((request) => request.url === '/search');
  expect(JSON.parse(String(classPart?.init?.body))).toMatchObject({
    query: 'part',
    types: ['class', 'branch'],
    lang: 'hu',
  });
  expect(combined.sources).toEqual([{ sourceSystem: 'bioportal', sourceAcronym: 'DOID' }]);
  const alone = await client.search({ query: 'part', types: ['property'] });
  expect(alone.sources).toEqual([]);
  const propertyPart = at(
    sent.filter((request) => request.url === '/properties/search'),
    0,
  );
  expect(propertyPart.init).toMatchObject({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
});

it('replaces only the final search segment of a base that has the word in it', async () => {
  const sent = recorder((url) => (url.endsWith('integrated-search') ? { totalCount: 0, collection: [] } : []));
  const client = configured();
  client.setBaseUrl('https://research.example/search');
  await client.searchWithin({ query: 'q' }, { constraints: [], actions: [] });
  await client.propertyVersions('RO');
  expect(sent.map((request) => request.url)).toEqual([
    'https://research.example/search/bioportal/integrated-search',
    'https://research.example/search/properties/versions?source_acronym=RO',
  ]);
  expect(at(sent, 0).init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json' } });
});

it("reports a refused field search in the server's words, or by its status", async () => {
  const answers = [
    new Response(JSON.stringify({ message: 'Too many constraints' }), { status: 400 }),
    new Response('', { status: 502 }),
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answers.shift()),
  );
  const client = configured();
  const failure = await client.searchWithin({ query: 'q' }, { constraints: [], actions: [] }).catch((e: unknown) => e);
  expect(messageOf(failure, phrase('errors.searchFailed'))).toBe('Too many constraints');
  const unexplained = await client
    .searchWithin({ query: 'q' }, { constraints: [], actions: [] })
    .catch((e: unknown) => e);
  expect(messageOf(unexplained, phrase('errors.searchFailed'))).toEqual(
    phrase('errors.serverAnswered', { status: 502 }),
  );
});

it("passes the caller's cancellation to every tree and release request", async () => {
  const sent = recorder((url) =>
    url.includes('/search/hierarchy')
      ? { sourceAcronym: 'DOID', termIri: 'urn:t', termLabel: 't', totalCount: 0 }
      : url.includes('/properties/hierarchy')
        ? partTree
        : [],
  );
  const client = configured();
  const controller = new AbortController();
  const { signal } = controller;
  await client.hierarchy('DOID', 'urn:t', undefined, signal);
  await client.propertyVersions('RO', signal);
  await client.propertyHierarchy(partHit, signal);
  // Each request carries its own deadline as well, so what reaches fetch is a signal that follows
  // the caller's rather than the caller's itself.
  expect(sent.map((request) => request.init?.signal?.aborted)).toEqual([false, false, false]);
  controller.abort();
  expect(sent.map((request) => request.init?.signal?.aborted)).toEqual([true, true, true]);
});

it('gives up on a server that does not answer, and says so rather than that it is unreachable', async () => {
  const deadline = new AbortController();
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(init.signal!.reason)),
        ),
    ),
  );
  const client = configured();
  const asked = client.search({ query: 'q', types: ['class'] }, new AbortController().signal);
  deadline.abort(new DOMException('The operation timed out.', 'TimeoutError'));
  await expect(asked).rejects.toThrow();
  expect(await asked.catch((failure: unknown) => messageOf(failure, phrase('errors.searchFailed')))).toEqual(
    phrase('errors.timedOut', { seconds: 30 }),
  );
  expect(AbortSignal.timeout).toHaveBeenCalledWith(30_000);
});

it("lets the caller's cancellation stay a cancellation while the deadline stands", async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))),
        ),
    ),
  );
  const controller = new AbortController();
  const asked = configured().search({ query: 'q', types: ['class'] }, controller.signal);
  controller.abort();
  await expect(asked).rejects.toMatchObject({ name: 'AbortError' });
});

it('fails a tree read the server refused for any reason but absence, and keeps an unreadable 404 an absence', async () => {
  const answers = [
    new Response(JSON.stringify({ message: 42 }), { status: 503 }),
    new Response('<html>Not found</html>', { status: 404 }),
  ];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => answers.shift()),
  );
  const client = configured();
  expect(await client.hierarchy('DOID', 'urn:t')).toEqual({
    kind: 'failed',
    reason: phrase('errors.serverAnswered', { status: 503 }),
  });
  expect(await client.hierarchy('DOID', 'urn:t')).toEqual({
    kind: 'absent',
    reason: phrase('errors.termNotHeld', { iri: 'urn:t', acronym: 'DOID' }),
  });
});

it('posts shadow selection telemetry to /search/selections with CEDAR REST field names', () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ accepted: true, queued: true }), { status: 202 }));
  vi.stubGlobal('fetch', fetcher);
  const client = configured('https://terms.example/');
  client.recordSelection({
    query: 'melanoma',
    surface: 'termFold',
    authority: 'bioportal',
    sourceAcronym: 'DOID',
    termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
    shownRank: 1,
    foldSize: 54,
    offset: 0,
    narrowed: false,
    sessionId: 'sess-1',
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = at(fetcher.mock.calls, 0) as unknown as [string, RequestInit];
  expect(url).toBe('https://terms.example/search/selections');
  expect(init.method).toBe('POST');
  expect(init.keepalive).toBe(true);
  expect(JSON.parse(String(init.body))).toEqual({
    query: 'melanoma',
    surface: 'termFold',
    authority: 'bioportal',
    sourceAcronym: 'DOID',
    termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
    shownRank: 1,
    foldSize: 54,
    offset: 0,
    narrowed: false,
    sessionId: 'sess-1',
  });
});

it('fails closed on selection telemetry when unconfigured and swallows fetch failures', async () => {
  const fetcher = vi.fn(async () => {
    throw new TypeError('Failed to fetch');
  });
  vi.stubGlobal('fetch', fetcher);
  const unconfigured = new TerminologyClient();
  unconfigured.recordSelection({
    query: 'melanoma',
    surface: 'termFold',
    sourceAcronym: 'DOID',
    shownRank: 0,
    foldSize: 1,
    offset: 0,
    narrowed: false,
    sessionId: 'sess-1',
  });
  expect(fetcher).not.toHaveBeenCalled();

  const client = configured('https://terms.example/');
  expect(() =>
    client.recordSelection({
      query: 'melanoma',
      surface: 'ontologyTab',
      sourceAcronym: 'DOID',
      shownRank: 0,
      foldSize: 1,
      offset: 0,
      narrowed: false,
      sessionId: 'sess-1',
    }),
  ).not.toThrow();
  await Promise.resolve();
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('preserves caller aborts and timeouts raised while reading JSON response bodies', async () => {
  const controller = new AbortController();
  const abortError = new DOMException('Aborted', 'AbortError');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        controller.abort(abortError);
        throw abortError;
      },
    })),
  );
  await expect(configured().search({ query: 'melanoma', types: ['class'] }, controller.signal)).rejects.toBe(
    abortError,
  );

  const expired = new AbortController();
  expired.abort(new DOMException('Timed out', 'TimeoutError'));
  vi.spyOn(AbortSignal, 'timeout').mockReturnValue(expired.signal);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new DOMException('Timed out', 'TimeoutError');
      },
    })),
  );
  const failure = await configured()
    .search({ query: 'melanoma', types: ['class'] })
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(messageOf(failure, phrase('errors.searchFailed'))).toEqual(phrase('errors.timedOut', { seconds: 30 }));
});
