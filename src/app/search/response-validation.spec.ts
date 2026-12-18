import { describe, expect, it } from 'vitest';
import { readSearchResponse, validHierarchy, validSearchResponse } from './response-validation';

/**
 * What the picker accepts from `POST /search` and `GET /search/hierarchy`.
 *
 * Each kind of hit is held to the fields a row and a constraint read from it. An answer with one
 * malformed hit of a kind the picker shows is refused whole, and a kind the picker does not know is
 * left out.
 */
const base = { sourceSystem: 'bioportal', sourceAcronym: 'DOID' };
const hits = {
  class: { ...base, type: 'class', termIri: 'urn:term', termLabel: 'term' },
  property: { ...base, type: 'property', termIri: 'urn:p', termLabel: 'p', versionId: 'v', propertyKind: 'datatype' },
  branch: { ...base, type: 'branch', termBaseIri: 'urn:root', termBaseLabel: 'root' },
  valueSet: { ...base, type: 'valueSet', termBaseIri: 'urn:set' },
  ontology: { ...base, type: 'ontology' },
} as const;
type Kind = keyof typeof hits;

const envelope = (kind: Kind, hit: Record<string, unknown>) => ({
  query: 'q',
  sources: [{ ...base, served: 'local', pinnable: true }],
  results: { [kind]: { totalCount: 1, countCapped: false, collection: [hit] } },
});

describe('a search answer', () => {
  it.each(Object.keys(hits) as Kind[])('accepts a well-formed %s hit', (kind) => {
    expect(validSearchResponse(envelope(kind, hits[kind]))).toBe(true);
  });

  it.each([
    ['class', { termIri: 'not an iri' }],
    ['class', { termLabel: undefined }],
    ['class', { type: 'branch' }],
    ['class', { sourceAcronym: undefined }],
    ['class', { sourceSystem: 7 }],
    ['property', { versionId: undefined }],
    ['property', { propertyKind: 'functional' }],
    ['property', { termIri: 'bare' }],
    ['branch', { termBaseLabel: undefined }],
    ['branch', { termBaseIri: 'bare' }],
    ['valueSet', { termBaseLabel: 3 }],
    ['valueSet', { termBaseIri: undefined }],
  ] as const)('refuses a %s hit with %j', (kind, change) => {
    expect(validSearchResponse(envelope(kind, { ...hits[kind], ...change }))).toBe(false);
  });

  it.each(['object', 'datatype', 'annotation'])('accepts a property of kind %s', (propertyKind) => {
    expect(validSearchResponse(envelope('property', { ...hits.property, propertyKind }))).toBe(true);
  });

  it('accepts a value set with a label, and an ontology with nothing but its address', () => {
    expect(validSearchResponse(envelope('valueSet', { ...hits.valueSet, termBaseLabel: 'Set' }))).toBe(true);
    expect(validSearchResponse(envelope('ontology', { ...hits.ontology, termIri: 'not read' }))).toBe(true);
  });

  it.each(['path', 'examples', 'matchedTerms'])('holds every reference in %s to a term IRI and a text label', (key) => {
    const valid = (refs: unknown) => validSearchResponse(envelope('class', { ...hits.class, [key]: refs }));
    expect(valid([{ termIri: 'urn:a' }, { termIri: 'urn:b', termLabel: 'b' }])).toBe(true);
    expect(valid([])).toBe(true);
    expect(valid({ termIri: 'urn:a' })).toBe(false);
    expect(valid([{ termIri: 'bare' }])).toBe(false);
    expect(valid([{ termIri: 'urn:a', termLabel: 1 }])).toBe(false);
    expect(valid(['urn:a'])).toBe(false);
  });

  it.each(['matchedLabels', 'names'])('holds every name in %s to a text label', (key) => {
    const valid = (labels: unknown) => validSearchResponse(envelope('branch', { ...hits.branch, [key]: labels }));
    expect(valid([{ label: 'melanoma', language: 'en' }])).toBe(true);
    expect(valid([{ label: 3 }])).toBe(false);
    expect(valid([{ label: 'melanoma' }, { label: 3 }])).toBe(false);
    expect(valid(['melanoma'])).toBe(false);
    expect(valid('melanoma')).toBe(false);
  });

  it('holds each source to an acronym and a system, and its versions to a list', () => {
    const valid = (source: Record<string, unknown>) =>
      validSearchResponse({ ...envelope('class', hits.class), sources: [source] });
    expect(valid({ ...base, versions: [] })).toBe(true);
    expect(valid({ ...base, versions: {} })).toBe(false);
    expect(valid({ sourceAcronym: 'DOID' })).toBe(false);
    expect(valid({ sourceSystem: 'bioportal' })).toBe(false);
  });

  it('holds the name a source carries to text, which the picker shows and matches the query against', () => {
    const valid = (source: Record<string, unknown>) =>
      validSearchResponse({ ...envelope('class', hits.class), sources: [{ ...base, ...source }] });
    expect(valid({})).toBe(true);
    expect(valid({ sourceName: 'Human Disease Ontology' })).toBe(true);
    for (const wrong of [3, null, ['Human Disease Ontology'], { en: 'Human Disease Ontology' }]) {
      expect(valid({ sourceName: wrong })).toBe(false);
    }
  });

  it('holds each release a source names to text labels, which the picker shows', () => {
    const valid = (source: Record<string, unknown>) =>
      validSearchResponse({ ...envelope('class', hits.class), sources: [{ ...base, ...source }] });
    const release = { id: 'hash', effectiveDate: '2026-11-01', declaredVersion: '2026-11', superseded: false };
    expect(valid({ version: release, versions: [release, { id: 'older' }] })).toBe(true);
    expect(valid({ version: {} })).toBe(true);
    for (const wrong of [{ id: 3 }, { effectiveDate: 20261101 }, { declaredVersion: null }, { superseded: 'no' }]) {
      expect(valid({ version: wrong })).toBe(false);
      expect(valid({ versions: [release, wrong] })).toBe(false);
    }
    expect(valid({ version: 'hash' })).toBe(false);
    expect(valid({ versions: ['hash'] })).toBe(false);
  });

  it('refuses a kind with no count or no list, and an envelope without its query', () => {
    const results = (block: unknown) => validSearchResponse({ query: 'q', sources: [], results: { class: block } });
    expect(results({ totalCount: -1, collection: [] })).toBe(false);
    expect(results({ totalCount: 0.5, collection: [] })).toBe(false);
    expect(results({ totalCount: 0 })).toBe(false);
    expect(results([])).toBe(false);
    expect(results(undefined)).toBe(true);
    expect(validSearchResponse({ sources: [], results: {} })).toBe(false);
    expect(validSearchResponse({ query: 'q', sources: [], results: [] })).toBe(false);
    expect(validSearchResponse({ query: 'q', sources: [], results: { term: { totalCount: 0, collection: [] } } })).toBe(
      false,
    );
  });
});

describe('reading a search answer', () => {
  const block = (extra: Record<string, unknown>) => ({ totalCount: 0, countCapped: false, collection: [], ...extra });
  const read = (classBlock: Record<string, unknown>) =>
    readSearchResponse({ query: 'q', sources: [], results: { class: classBlock } })?.results.class;

  it('leaves out a kind it does not know and keeps the rest of the answer', () => {
    const answer = readSearchResponse({
      query: 'q',
      sources: [],
      results: { class: block({}), lexicon: { anything: true } },
      took: 3,
    });
    expect(Object.keys(answer?.results ?? {})).toEqual(['class']);
    expect(answer).toMatchObject({ query: 'q', took: 3 });
  });

  it('works out the page from the offset the block was served at, and from its request where it states none', () => {
    expect(read(block({ request: { limit: 25, offset: 0 }, currentOffset: 50 }))).toMatchObject({
      page: 3,
      pageSize: 25,
    });
    expect(read(block({ request: { limit: 25, offset: 25 } }))).toMatchObject({ page: 2, pageSize: 25 });
    expect(read(block({ request: { limit: 10, offset: 9 } }))).toMatchObject({ page: 1, pageSize: 10 });
    expect(read(block({ request: { limit: 1, offset: 0 } }))).toMatchObject({ page: 1, pageSize: 1 });
  });

  it('keeps the page a block states when its window cannot be read', () => {
    for (const request of [
      { limit: 0, offset: 0 },
      { limit: 25, offset: -1 },
      { limit: '25', offset: 0 },
      { offset: 0 },
    ])
      expect(read(block({ request, page: 4, pageSize: 5 }))).toMatchObject({ page: 4, pageSize: 5 });
    expect(read(block({ request: 'limit=25', page: 4 }))).toMatchObject({ page: 4 });
    expect(read(block({ request: { limit: 25, offset: 0 }, currentOffset: 1.5, page: 4 }))).toMatchObject({ page: 4 });
  });

  it('is not an answer without results, or with a malformed kind it knows', () => {
    expect(readSearchResponse({ query: 'q', sources: [] })).toBeNull();
    expect(readSearchResponse([])).toBeNull();
    expect(readSearchResponse({ query: 'q', sources: [], results: { class: 'none' } })).toBeNull();
    expect(readSearchResponse({ query: 'q', sources: [], results: { class: null } })).toBeNull();
  });
});

/**
 * Links the model library refuses, each of which it would throw on when the author picked the term.
 * A host may show a link as a page or an image, so none of these reaches it.
 */
const refusedLinks = [
  null,
  'https://example.org',
  { landingPage: 'javascript:alert(1)' },
  { icon: 'data:image/svg+xml,<svg onload=alert(1)>' },
  { landingPage: 'https://example.org', provider: 'epa' },
];
const goodLinks = { landingPage: 'https://example.org/term', icon: 'https://example.org/icon.svg' };

describe('the links a search answer carries', () => {
  it.each(refusedLinks)('refuse the answer when a hit carries %j', (refused) => {
    expect(validSearchResponse(envelope('class', { ...hits.class, links: goodLinks }))).toBe(true);
    expect(validSearchResponse(envelope('class', { ...hits.class, links: refused }))).toBe(false);
  });

  it.each(refusedLinks)("refuse the answer when a source's block carries %j", (refused) => {
    const answer = envelope('class', hits.class);
    expect(validSearchResponse({ ...answer, sources: [{ ...base, links: goodLinks }] })).toBe(true);
    expect(validSearchResponse({ ...answer, sources: [{ ...base, links: refused }] })).toBe(false);
  });

  it('refuses a source release history entry that omits its version id', () => {
    const answer = envelope('class', hits.class);
    expect(
      validSearchResponse({ ...answer, sources: [{ ...base, versions: [{ id: 'h1', declaredVersion: '1.0' }] }] }),
    ).toBe(true);
    expect(validSearchResponse({ ...answer, sources: [{ ...base, versions: [{ declaredVersion: '1.0' }] }] })).toBe(
      false,
    );
  });

  it.each(refusedLinks)('refuse a tree that carries %j for its term or a child', (refused) => {
    const tree = { sourceAcronym: 'DOID', termIri: 'urn:term', termLabel: 'term', totalCount: 1 };
    const child = { termIri: 'urn:child', termLabel: 'child', hasChildren: false, descendantCount: 0 };
    const valid = (value: unknown) => validHierarchy(value, 'DOID', 'urn:term');
    expect(valid({ ...tree, links: goodLinks, children: [{ ...child, links: goodLinks }] })).toBe(true);
    expect(valid({ ...tree, links: refused })).toBe(false);
    expect(valid({ ...tree, children: [{ ...child, links: refused }] })).toBe(false);
  });
});

describe('a hierarchy answer', () => {
  const tree = { sourceAcronym: 'DOID', termIri: 'urn:term', termLabel: 'term', totalCount: 0 };
  const valid = (value: unknown) => validHierarchy(value, 'DOID', 'urn:term');

  it('is about the term and source it was asked for, with a label and a count of children', () => {
    expect(valid(tree)).toBe(true);
    expect(valid({ ...tree, path: [{ termIri: 'urn:root', termLabel: 'root' }], children: [] })).toBe(true);
    expect(valid({ ...tree, termLabel: undefined })).toBe(false);
    expect(valid({ ...tree, totalCount: -1 })).toBe(false);
    expect(valid({ ...tree, totalCount: undefined })).toBe(false);
    expect(valid({ ...tree, path: [{ termIri: 'bare' }] })).toBe(false);
    expect(valid({ ...tree, children: [{ termIri: 'urn:child', termLabel: false }] })).toBe(false);
  });
});
