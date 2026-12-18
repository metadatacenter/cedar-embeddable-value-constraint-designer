import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient } from './search/terminology-client';
import type { ControlledTermConfig } from './search/constraint-set';
import type {
  BranchHit,
  ClassHit,
  Hierarchy,
  OntologyHit,
  PropertyHit,
  SearchResponse,
  TreeRow,
  ValueSetHit,
} from './search/search-types';
import { at } from '../testing/at';

/**
 * Selection, browsing and table editing, driven through the picker's own methods.
 *
 * The browser suites click through the same paths. These state what each step leaves behind, which a
 * screenshot cannot: which term is picked, which tree is read, and what the draft holds.
 */
const DOID = 'http://purl.obolibrary.org/obo/DOID_';
const melanoma: ClassHit = {
  type: 'class',
  sourceSystem: 'bioportal',
  sourceAcronym: 'DOID',
  termIri: `${DOID}1909`,
  termType: 'class',
  termLabel: 'melanoma',
  obsolete: false,
  hasChildren: true,
  descendantCount: 4,
};
const disease: BranchHit = {
  type: 'branch',
  sourceSystem: 'bioportal',
  sourceAcronym: 'DOID',
  termBaseIri: `${DOID}4`,
  termBaseLabel: 'disease',
  descendantCount: 12220,
  obsolete: false,
};
const ontology: OntologyHit = { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'DOID' };
/** A BioPortal source as the narrowing panel holds one. */
const bp = (sourceAcronym: string) => ({ sourceSystem: 'bioportal', sourceAcronym });
const part: PropertyHit = {
  type: 'property',
  sourceSystem: 'bioportal',
  sourceAcronym: 'RO',
  versionId: 'pin',
  termIri: 'urn:part',
  termLabel: 'part of',
  propertyKind: 'object',
  obsolete: false,
  hasChildren: false,
};
const tree = (iri: string, label: string, extra: Partial<Hierarchy> = {}): Hierarchy => ({
  sourceAcronym: 'DOID',
  termIri: iri,
  termLabel: label,
  children: [],
  childCount: 0,
  descendantCount: 0,
  ...extra,
});
const answer: SearchResponse = {
  query: 'melanoma',
  sources: [
    {
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      sourceName: 'Human Disease Ontology',
      sourceIri: 'http://purl.obolibrary.org/obo/doid',
      served: 'local',
      pinnable: true,
      versionCount: 3,
      version: { id: 'current-hash' },
    },
  ],
  results: {
    class: { totalCount: 1, countCapped: false, page: 1, pageSize: 25, collection: [melanoma] },
  },
};

describe('picker selection and browsing', () => {
  const client = { setBaseUrl: vi.fn(), search: vi.fn(), searchWithin: vi.fn(), hierarchy: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    client.search.mockReset().mockResolvedValue(answer);
    client.hierarchy.mockReset().mockResolvedValue({ kind: 'found', hierarchy: tree(melanoma.termIri, 'melanoma') });
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });
  function setup(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    fixture.componentRef.setInput('query', 'melanoma');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    return { fixture, picker: fixture.componentInstance };
  }
  const row = (iri: string, label: string, extra: Partial<TreeRow> = {}): TreeRow => ({
    key: iri,
    acronym: 'DOID',
    iri,
    label,
    depth: 1,
    self: false,
    onSpine: false,
    open: false,
    loading: false,
    hasChildren: false,
    descendantCount: 2,
    shown: 0,
    total: 0,
    position: 1,
    setSize: 1,
    ...extra,
  });

  describe('what identifies a row', () => {
    it('keys each kind by what addresses it, so two kinds sharing an IRI stay apart', () => {
      const { picker } = setup();
      const doidSource = JSON.stringify(['bioportal', 'DOID']);
      expect(picker['keyOf'](melanoma)).toBe(JSON.stringify(['class', doidSource, `${DOID}1909`]));
      expect(picker['keyOf'](disease)).toBe(JSON.stringify(['branch', doidSource, `${DOID}4`]));
      expect(picker['keyOf'](ontology)).toBe(JSON.stringify(['ontology', doidSource]));
      // An acronym is its system's own, so the same acronym in another system is another row.
      expect(picker['keyOf']({ ...melanoma, sourceSystem: 'agroportal' })).not.toBe(picker['keyOf'](melanoma));
      expect(
        picker['keyOf']({
          type: 'valueSet',
          sourceSystem: 'bioportal',
          sourceAcronym: 'CEDARVS',
          termBaseIri: 'urn:sex',
          termBaseLabel: 'Sex',
        }),
      ).toBe(JSON.stringify(['valueSet', JSON.stringify(['bioportal', 'CEDARVS']), 'urn:sex']));
      expect(
        picker['keyOf']({
          type: 'property',
          sourceSystem: 'bioportal',
          sourceAcronym: 'RO',
          versionId: 'pin',
          termIri: 'urn:part',
          termLabel: 'part of',
          propertyKind: 'object',
          obsolete: false,
          hasChildren: false,
        }),
      ).toBe(JSON.stringify(['property', JSON.stringify(['bioportal', 'RO']), 'object', 'urn:part', 'pin']));
    });

    it('records a term by its IRI, a branch by its root and an ontology by its acronym', () => {
      const { picker } = setup();
      expect(picker['termIriOf'](melanoma)).toBe(`${DOID}1909`);
      expect(picker['termIriOf'](disease)).toBe(`${DOID}4`);
      expect(picker['termIriOf'](ontology)).toBe('DOID');
      expect(picker['termIriOf'](part)).toBe('urn:part');
    });

    it('splits an IRI where its local name begins', () => {
      const { picker } = setup();
      expect(picker['localNameOf'](`${DOID}1909`)).toBe('DOID_1909');
      expect(picker['namespaceOf'](`${DOID}1909`)).toBe('http://purl.obolibrary.org/obo/');
      expect(picker['localNameOf']('http://www.w3.org/2002/07/owl#Thing')).toBe('Thing');
      expect(picker['namespaceOf']('http://www.w3.org/2002/07/owl#Thing')).toBe('http://www.w3.org/2002/07/owl#');
      expect(picker['localNameOf']('urn:x')).toBe('urn:x');
      expect(picker['localNameOf']('#Thing')).toBe('Thing');
      expect(picker['namespaceOf']('urn:x')).toBe('');
    });
  });

  describe('marking and picking', () => {
    it('marks a row and picks it, and a second click closes its panel but keeps the pick', async () => {
      const { picker } = setup();
      await picker['run']('melanoma');
      picker['mark'](melanoma);
      expect(picker['isMarked'](melanoma)).toBe(true);
      expect(picker['isSelected'](melanoma)).toBe(true);
      expect(picker['isSelected']({ ...melanoma, termIri: `${DOID}0` })).toBe(false);
      expect(client.hierarchy).toHaveBeenCalledWith('DOID', `${DOID}1909`, undefined, expect.any(AbortSignal));
      picker['mark'](melanoma);
      expect(picker['isMarked'](melanoma)).toBe(false);
      expect(picker['isSelected'](melanoma)).toBe(true);
    });

    it('reads no tree for an ontology row, even one stepped to another release', () => {
      const { picker } = setup();
      picker['pinned'].set(new Map([['DOID', { id: 'older' }]]));
      picker['mark'](ontology);
      expect(picker['isMarked'](ontology)).toBe(true);
      expect(client.hierarchy).not.toHaveBeenCalled();
    });

    it('keeps a pick with the tab it was made on', () => {
      const { picker } = setup();
      picker['setPick'](melanoma);
      picker['activeTab'].set('branch');
      expect(picker['picked']()).toBeNull();
      picker['setPick'](disease);
      picker['activeTab'].set('class');
      expect(picker['picked']()).toBe(melanoma);
    });

    it('holds the open group of each tab apart, though a term and a branch share its label', async () => {
      const branch: BranchHit = { ...disease, termBaseIri: `${DOID}1909`, termBaseLabel: 'melanoma' };
      client.search.mockResolvedValue({
        ...answer,
        results: {
          ...answer.results,
          branch: { totalCount: 1, countCapped: false, page: 1, pageSize: 25, collection: [branch] },
        },
      });
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      const open = () => {
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).shadowRoot!.querySelectorAll('.row.group.open').length;
      };
      picker['toggle']('melanoma', [melanoma]);
      expect(open()).toBe(1);
      picker['showTab']('branch');
      expect(open()).toBe(0);
      expect(picker['expanded']()).toBeNull();
      picker['toggle']('melanoma', [branch]);
      expect(open()).toBe(1);
      picker['toggle']('melanoma');
      expect(open()).toBe(0);
      picker['showTab']('class');
      expect(picker['expanded']()).toBe('melanoma');
      expect(open()).toBe(1);
    });

    it('picks the first row of a fold it opens, unless one of its rows is already picked', () => {
      const { picker } = setup();
      const other = { ...melanoma, sourceAcronym: 'NCIT', termIri: 'urn:ncit' };
      picker['toggle']('melanoma', [melanoma, other]);
      expect(picker['expanded']()).toBe('melanoma');
      expect(picker['picked']()).toBe(melanoma);
      picker['toggle']('melanoma');
      expect(picker['expanded']()).toBeNull();
      picker['setPick'](other);
      picker['toggle']('melanoma', [melanoma, other]);
      expect(picker['picked']()).toBe(other);
    });
  });

  describe('a tree', () => {
    it('keys each node by source, IRI and the release it is read at', () => {
      const { picker } = setup();
      expect(picker['nodeKey']('DOID', 'urn:x')).toBe('DOID\u0000urn:x\u0000');
      picker['pinned'].set(new Map([['DOID', { id: 'old' }]]));
      expect(picker['nodeKey']('DOID', 'urn:x')).toBe('DOID\u0000urn:x\u0000old');
    });

    it('opens the marked term and draws its tree', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValue({
        kind: 'found',
        hierarchy: tree(melanoma.termIri, 'melanoma', {
          path: [{ termIri: `${DOID}4`, termLabel: 'disease' }],
          children: [{ termIri: 'urn:uveal', termLabel: 'uveal melanoma', hasChildren: false, descendantCount: 0 }],
          childCount: 1,
        }),
      });
      picker['mark'](melanoma);
      await vi.waitFor(() => expect(picker['treeRows'](melanoma)).toHaveLength(3));
      expect(picker['treeRows'](melanoma).map((r) => [r.label, r.depth, r.open])).toEqual([
        ['disease', 0, false],
        ['melanoma', 1, true],
        ['uveal melanoma', 2, false],
      ]);
      expect(picker['treeRows'](disease)).toEqual([]);
    });

    it('cancels the tree reads the last question made when a new one is asked', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.hierarchy.mockReturnValue(new Promise(() => undefined));
      picker['mark'](melanoma);
      await vi.advanceTimersByTimeAsync(0);
      const read = at(client.hierarchy.mock.calls, 0);
      const signal = read[3] as AbortSignal;
      expect(signal.aborted).toBe(false);
      fixture.componentRef.setInput('query', 'carcinoma');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      expect(signal.aborted).toBe(true);
    });

    it('opens a node by reading its children once, and closes it without reading again', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValue({ kind: 'found', hierarchy: tree('urn:child', 'child', { childCount: 2 }) });
      picker['error'].set('an earlier failure');
      await picker['toggleNode']('DOID', 'urn:child');
      expect(picker['error']()).toBeNull();
      const key = picker['nodeKey']('DOID', 'urn:child');
      expect(picker['openNodes']().has(key)).toBe(true);
      expect(picker['nodes']().get(key)).toMatchObject({ childCount: 2 });
      await picker['toggleNode']('DOID', 'urn:child');
      expect(picker['openNodes']().has(key)).toBe(false);
      await picker['toggleNode']('DOID', 'urn:child');
      expect(client.hierarchy).toHaveBeenCalledTimes(1);
      expect(picker['openNodes']().has(key)).toBe(true);
    });

    it('holds a node the store does not hold as empty, and says why', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValue({ kind: 'absent', reason: 'not in this release' });
      await picker['toggleNode']('DOID', 'urn:gone');
      expect(picker['nodes']().get(picker['nodeKey']('DOID', 'urn:gone'))).toBeNull();
      expect(picker['error']()).toBe('not in this release');
    });

    it('reads the next page of a node from the children it already has', async () => {
      const { picker } = setup();
      const key = picker['nodeKey']('DOID', 'urn:node');
      const first = { termIri: 'urn:a', termLabel: 'a', hasChildren: false, descendantCount: 0 };
      const second = { termIri: 'urn:b', termLabel: 'b', hasChildren: false, descendantCount: 0 };
      picker['nodes'].set(new Map([[key, tree('urn:node', 'node', { children: [first], childCount: 2 })]]));
      client.hierarchy.mockResolvedValue({
        kind: 'found',
        hierarchy: tree('urn:node', 'node', { children: [second], childCount: 2 }),
      });
      await picker['showMore']('DOID', 'urn:node');
      expect(client.hierarchy).toHaveBeenCalledWith('DOID', 'urn:node', undefined, expect.any(AbortSignal), 1);
      expect(picker['nodes']().get(key)?.children).toEqual([first, second]);
      await picker['showMore']('DOID', 'urn:unread');
      expect(client.hierarchy).toHaveBeenCalledTimes(1);
    });

    it('draws a child a page repeats once, and stops reading a node whose page adds nothing', async () => {
      const { picker } = setup();
      const key = picker['nodeKey']('DOID', 'urn:node');
      const first = { termIri: 'urn:a', termLabel: 'a', hasChildren: false, descendantCount: 0 };
      const second = { termIri: 'urn:b', termLabel: 'b', hasChildren: false, descendantCount: 0 };
      picker['nodes'].set(new Map([[key, tree('urn:node', 'node', { children: [first], childCount: 5 })]]));
      // A server that miscounts the node, and serves an overlapping page.
      client.hierarchy.mockResolvedValue({
        kind: 'found',
        hierarchy: tree('urn:node', 'node', { children: [first, second], childCount: 5 }),
      });
      await picker['showMore']('DOID', 'urn:node');
      expect(picker['nodes']().get(key)?.children).toEqual([first, second]);
      await picker['showMore']('DOID', 'urn:node');
      expect(picker['nodes']().get(key)?.children).toEqual([first, second]);
      await picker['showMore']('DOID', 'urn:node');
      expect(client.hierarchy).toHaveBeenCalledTimes(2);
    });

    it('says why a page of children could not be read, and keeps the ones it has', async () => {
      const { picker } = setup();
      const key = picker['nodeKey']('DOID', 'urn:node');
      const held = tree('urn:node', 'node', { children: [], childCount: 2 });
      picker['nodes'].set(new Map([[key, held]]));
      client.hierarchy.mockResolvedValue({ kind: 'failed', reason: 'offline' });
      await picker['showMore']('DOID', 'urn:node');
      expect(picker['error']()).toBe('offline');
      expect(picker['nodes']().get(key)).toBe(held);
    });

    it('shapes a browsed term as the class it would be chosen as, and re-roots the panel on it', async () => {
      const { picker } = setup();
      const links = { landingPage: 'https://example.org/uveal' };
      const uveal = row('urn:uveal', 'uveal melanoma', { hasChildren: true, links, definition: 'Of the eye.' });
      picker['mark'](melanoma);
      void picker['pickNode'](melanoma, uveal);
      const picked = picker['picked']();
      expect(picked).toEqual({
        type: 'class',
        sourceSystem: 'bioportal',
        sourceAcronym: 'DOID',
        termIri: 'urn:uveal',
        links,
        termType: 'class',
        termLabel: 'uveal melanoma',
        obsolete: false,
        hasChildren: true,
        descendantCount: 2,
        definition: 'Of the eye.',
      });
      expect(client.hierarchy).toHaveBeenLastCalledWith('DOID', 'urn:uveal', undefined, expect.any(AbortSignal));
      expect(picker['isPicked'](uveal)).toBe(true);
      expect(picker['isPicked']({ ...uveal, acronym: 'NCIT' })).toBe(false);
      expect(picker['isPicked']({ ...uveal, iri: 'urn:other' })).toBe(false);
      expect(picker['treeFocus'](melanoma)).toEqual(picked);
    });

    it("keeps the row's own tree when the pick is the row, from another source, or the row holds no tree", () => {
      const { picker } = setup();
      expect(picker['treeFocus'](melanoma)).toBe(melanoma);
      picker['setPick']({ ...melanoma, termLabel: 'same term' });
      expect(picker['treeFocus'](melanoma)).toBe(melanoma);
      picker['setPick']({ ...melanoma, sourceAcronym: 'NCIT', termIri: 'urn:ncit' });
      expect(picker['treeFocus'](melanoma)).toBe(melanoma);
      picker['setPick']({ ...melanoma, termIri: 'urn:other' });
      expect(picker['treeFocus'](ontology)).toBe(ontology);
      picker['setPick'](disease);
      expect(picker['treeFocus'](melanoma)).toBe(melanoma);
    });

    it('carries a picked term into another release, and falls back to the row where that release lacks it', async () => {
      const { picker } = setup();
      // The search the typed query starts, so no later one replaces the answer this test browses.
      await vi.advanceTimersByTimeAsync(1000);
      picker['mark'](melanoma);
      await vi.waitFor(() => expect(picker['hierarchyOf'](melanoma)).toBeDefined());
      void picker['pickNode'](melanoma, row('urn:uveal', 'uveal melanoma'));
      client.hierarchy.mockImplementation(async (_acronym: string, iri: string) => ({
        kind: 'found',
        hierarchy: tree(iri, iri === 'urn:uveal' ? 'uveal melanoma, renamed' : 'melanoma'),
      }));
      picker['pinTo'](melanoma, { id: 'older' }, 1);
      await vi.waitFor(() => expect(picker['picked']()).toMatchObject({ termLabel: 'uveal melanoma, renamed' }));
      expect(picker['picked']()).toMatchObject({ termIri: 'urn:uveal' });

      client.hierarchy.mockImplementation(async (_acronym: string, iri: string) =>
        iri === 'urn:uveal'
          ? { kind: 'absent', reason: 'not in this release' }
          : { kind: 'found', hierarchy: tree(iri, 'melanoma') },
      );
      picker['pinTo'](melanoma, { id: 'oldest' }, 2);
      await vi.waitFor(() => expect(picker['picked']()).toBe(melanoma));
    });

    it("takes a carried term's links and definition from the release it is carried into", async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      picker['mark'](melanoma);
      await vi.waitFor(() => expect(picker['hierarchyOf'](melanoma)).toBeDefined());
      const links = { landingPage: 'https://example.org/old' };
      void picker['pickNode'](melanoma, row('urn:uveal', 'uveal melanoma', { links, definition: 'Old.' }));
      client.hierarchy.mockImplementation(async (_acronym: string, iri: string) => ({
        kind: 'found',
        hierarchy: tree(iri, 'uveal melanoma', iri === 'urn:uveal' ? { definition: 'New.' } : {}),
      }));
      picker['pinTo'](melanoma, { id: 'older' }, 1);
      await vi.waitFor(() => expect(picker['picked']()).toMatchObject({ definition: 'New.' }));
      expect(picker['picked']()).not.toHaveProperty('links');
    });
  });

  describe('releases', () => {
    it('pins a release chosen from the history, unpins on the current one, and opens the row it belongs to', () => {
      const { picker } = setup();
      picker['pinTo'](ontology, { id: 'older' }, 2);
      expect(picker['isPinned']('DOID')).toBe(true);
      expect(picker['isShowing']('DOID', { id: 'older' }, 2)).toBe(true);
      expect(picker['isShowing']('DOID', { id: 'current' }, 0)).toBe(false);
      expect(picker['isMarked'](ontology)).toBe(true);
      picker['pinTo'](ontology, { id: 'current' }, 0);
      expect(picker['isPinned']('DOID')).toBe(false);
      expect(picker['isShowing']('DOID', { id: 'current' }, 0)).toBe(true);
      expect(picker['isMarked'](ontology)).toBe(true);
    });

    it('folds the row away when the release already showing is chosen again', () => {
      const { picker } = setup();
      picker['mark'](ontology);
      picker['pinTo'](ontology, { id: 'current' }, 0);
      expect(picker['isMarked'](ontology)).toBe(false);
      expect(picker['isPinned']('DOID')).toBe(false);
    });

    it('reads the marked tree again at the release chosen', async () => {
      const { picker } = setup();
      picker['mark'](melanoma);
      picker['pinTo'](melanoma, { id: 'older' }, 1);
      expect(client.hierarchy).toHaveBeenLastCalledWith('DOID', `${DOID}1909`, 'older', expect.any(AbortSignal));
    });

    it('offers to step a pinnable source that holds more than one release, and only while constraints are authored', () => {
      const { fixture, picker } = setup();
      picker['response'].set(answer);
      expect(picker['versionCount']('DOID')).toBe(3);
      expect(picker['versionCount']('NCIT')).toBeUndefined();
      picker['response'].set({ ...answer, sources: [{ ...at(answer.sources, 0), versionCount: 1 }] });
      expect(picker['versionCount']('DOID')).toBeUndefined();
      picker['response'].set({ ...answer, sources: [{ ...at(answer.sources, 0), pinnable: false }] });
      expect(picker['versionCount']('DOID')).toBeUndefined();
      picker['response'].set(answer);
      fixture.componentRef.setInput('selectionMode', 'term');
      fixture.detectChanges();
      expect(picker['versionCount']('DOID')).toBeUndefined();
    });

    it("shows a constraint's own hash, else the hash its source was served at", () => {
      const { picker } = setup();
      picker['response'].set(answer);
      const unpinned: ControlledTermConfig = { sourceType: 'ontology', ontologyId: 'DOID' };
      expect(picker['constraintVersion']({ ...unpinned, version: { id: 'pinned' } })?.id).toBe('pinned');
      expect(picker['constraintVersion'](unpinned)?.id).toBe('current-hash');
      expect(picker['constraintVersion']({ ...unpinned, sourceSystem: 'bioportal' })?.id).toBe('current-hash');
      expect(picker['constraintVersion']({ ...unpinned, sourceSystem: 'ols' })).toBeUndefined();
      expect(picker['constraintVersion']({ sourceType: 'ontology', ontologyId: 'NCIT' })).toBeUndefined();
    });
  });

  describe('paging', () => {
    const page = (count: number, from = 0): SearchResponse => ({
      ...answer,
      sources: [{ ...at(answer.sources, 0), sourceAcronym: `S${from}` }],
      results: {
        class: {
          totalCount: 100,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: Array.from({ length: count }, (_, i) => ({
            ...melanoma,
            termIri: `urn:t${from + i}`,
            termLabel: `t${from + i}`,
          })),
        },
      },
    });

    it('appends the next page of one kind, and its sources, to what is shown', async () => {
      const { picker } = setup();
      client.search.mockResolvedValueOnce(page(25));
      await picker['run']('melanoma');
      expect(picker['pageOf']('class')).toBe(1);
      expect(picker['isExhausted']('class')).toBe(false);
      client.search.mockResolvedValueOnce(page(25, 25));
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenLastCalledWith(
        { query: 'melanoma', types: ['class'], page: 2, pageSize: 25, sources: undefined },
        expect.anything(),
      );
      expect(picker['pageOf']('class')).toBe(2);
      expect(picker['response']()?.results.class?.collection).toHaveLength(50);
      expect(picker['response']()?.sources.map((s) => s.sourceAcronym)).toEqual(['S0', 'S25']);
      expect(picker['isExhausted']('class')).toBe(false);
      expect(picker['searching']()).toBe(false);
    });

    it('ends the list at a short page, and asks no more', async () => {
      const { picker } = setup();
      client.search.mockResolvedValueOnce(page(25));
      await picker['run']('melanoma');
      client.search.mockResolvedValueOnce(page(3, 25));
      await picker['loadMore']('class');
      expect(picker['isExhausted']('class')).toBe(true);
      expect(picker['response']()?.results.class?.collection).toHaveLength(28);
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(2);
    });

    it('ends the list at an empty page without changing what is shown', async () => {
      const { picker } = setup();
      client.search.mockResolvedValueOnce(page(25));
      await picker['run']('melanoma');
      const shown = picker['response']();
      client.search.mockResolvedValueOnce(page(0, 25));
      await picker['loadMore']('class');
      expect(picker['isExhausted']('class')).toBe(true);
      expect(picker['response']()).toBe(shown);
      expect(picker['pageOf']('class')).toBe(1);
    });

    it('ends the list at a full page that adds nothing new, so a server repeating a page is not asked without end', async () => {
      const { picker } = setup();
      client.search.mockResolvedValue(page(25));
      await picker['run']('melanoma');
      await picker['loadMore']('class');
      expect(picker['isExhausted']('class')).toBe(true);
      for (let i = 0; i < 5; i++) await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(2);
      expect(picker['response']()?.results.class?.collection).toHaveLength(25);
    });

    it('ends the list at a short first page, and asks for no second', async () => {
      const { picker } = setup();
      client.search.mockResolvedValueOnce(page(3));
      await picker['run']('melanoma');
      expect(picker['isExhausted']('class')).toBe(true);
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(1);
    });

    it('ends the list where the server sent a short page, not where its usable rows ran short', async () => {
      const received = (response: SearchResponse, count: number): SearchResponse => ({
        ...response,
        results: { class: { ...response.results.class!, receivedCount: count } },
      });
      const { picker } = setup();
      client.search.mockResolvedValueOnce(received(page(24), 25));
      await picker['run']('melanoma');
      expect(picker['isExhausted']('class')).toBe(false);
      client.search.mockResolvedValueOnce(received(page(24, 24), 25));
      await picker['loadMore']('class');
      expect(picker['isExhausted']('class')).toBe(false);
      expect(picker['pageOf']('class')).toBe(2);
      client.search.mockResolvedValueOnce(received(page(9, 48), 10));
      await picker['loadMore']('class');
      expect(picker['isExhausted']('class')).toBe(true);
    });

    describe('filling a list too short to scroll', () => {
      /** A box taller than its rows, which is what makes the picker fetch on without a scroll. */
      const unfilled = (picker: CedarEmbeddableTermPicker) =>
        Object.defineProperty(picker, 'list', {
          value: () => ({ nativeElement: { clientHeight: 400, scrollHeight: 100 } }),
        });
      const classPages = () =>
        client.search.mock.calls
          .map(([query]) => query as { types?: string[]; page?: number })
          .filter((query) => query.types?.length === 1 && query.types[0] === 'class' && query.page !== undefined)
          .map((query) => query.page);

      it('asks for a failed page once, not again for as long as it fails', async () => {
        const { picker } = setup();
        unfilled(picker);
        client.search.mockResolvedValueOnce(page(25));
        client.search.mockRejectedValue(new Error('offline'));
        await picker['run']('melanoma');
        await vi.advanceTimersByTimeAsync(100);
        expect(classPages()).toEqual([2]);
        expect(picker['error']()).toBe('offline');
        expect(picker['isExhausted']('class')).toBe(false);
      });

      it('fills only the tab on screen, and not one the author left while its page was read', async () => {
        const { picker } = setup();
        unfilled(picker);
        let deliver!: (response: SearchResponse) => void;
        client.search.mockResolvedValueOnce(page(25));
        client.search.mockReturnValueOnce(new Promise<SearchResponse>((resolve) => (deliver = resolve)));
        // Every further page is full, so a tab filled out of sight would be fetched to its end.
        client.search.mockResolvedValue(page(25, 50));
        await picker['run']('melanoma');
        await vi.advanceTimersByTimeAsync(0);
        expect(classPages()).toEqual([2]);
        picker['showTab']('ontology');
        deliver(page(25, 25));
        await vi.advanceTimersByTimeAsync(100);
        expect(classPages()).toEqual([2]);
      });
    });

    it('asks for no page while a search runs, before any answer, or for a kind that failed', async () => {
      const { picker } = setup();
      await picker['loadMore']('class');
      expect(client.search).not.toHaveBeenCalled();
      client.search.mockResolvedValueOnce({ ...page(25), errors: { property: 'failed' } });
      await picker['run']('melanoma');
      await picker['loadMore']('property');
      picker['searching'].set(true);
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(1);
    });
  });

  describe('narrowing', () => {
    it('ranks no ontology for one character, which the server would refuse, and does for two', async () => {
      const { picker } = setup();
      picker['text'].set('c');
      await picker['openNarrowing']();
      expect(client.search).not.toHaveBeenCalled();
      expect(picker['candidates']()).toEqual([]);
      expect(picker['rankable']()).toBe(false);
      picker['closeNarrowing']();
      client.search.mockResolvedValueOnce({
        ...answer,
        query: 'ce',
        results: { ontology: { ...answer.results.class!, collection: [] } },
      });
      picker['text'].set('ce');
      await picker['openNarrowing']();
      expect(client.search).toHaveBeenCalledOnce();
      expect(at(client.search.mock.calls, 0)[0]).toMatchObject({ query: 'ce', types: ['ontology'] });
    });

    it("reads a term's tree once for any number who ask for it at once", async () => {
      const { picker } = setup();
      picker['response'].set(answer);
      let deliver!: (outcome: unknown) => void;
      client.hierarchy.mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)));
      const first = picker['readHierarchy'](melanoma);
      const second = picker['readHierarchy'](melanoma);
      deliver({ kind: 'found', hierarchy: tree(melanoma.termIri, 'melanoma') });
      await Promise.all([first, second]);
      expect(client.hierarchy).toHaveBeenCalledOnce();
      expect(picker['hierarchyOutcomeOf'](melanoma)).toMatchObject({ kind: 'found' });
    });

    it('drafts the ontologies ticked, and makes them the filter only on Apply and only when changed', () => {
      const { picker } = setup();
      picker['toggleCandidate'](bp('NCIT'));
      picker['toggleCandidate'](bp('DOID'));
      expect(picker['isDrafted'](bp('NCIT'))).toBe(true);
      expect(picker['narrowedTo']()).toEqual([]);
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toEqual([bp('NCIT'), bp('DOID')]);
      const applied = picker['narrowedTo']();
      picker['narrowingDraft'].set([bp('NCIT'), bp('DOID')]);
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toBe(applied);
      picker['narrowingDraft'].set([bp('DOID'), bp('NCIT')]);
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toEqual([bp('DOID'), bp('NCIT')]);
      picker['narrowingDraft'].set([bp('DOID'), bp('HP')]);
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toEqual([bp('DOID'), bp('HP')]);
      picker['narrowingDraft'].set([bp('DOID')]);
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toEqual([bp('DOID')]);
      picker['narrowingDraft'].set([bp('DOID'), bp('HP')]);
      picker['applyNarrowing']();
      picker['toggleCandidate'](bp('DOID'));
      expect(picker['narrowingDraft']()).toEqual([bp('HP')]);
      picker['clearDraft']();
      expect(picker['narrowingDraft']()).toEqual([]);
      picker['clearNarrowing']();
      expect(picker['narrowedTo']()).toEqual([]);
    });
  });

  describe('telling sources apart', () => {
    const agro = { ...at(answer.sources, 0), sourceSystem: 'agroportal', sourceName: 'Agronomy Disease Ontology' };

    it('keeps apart two systems that serve one acronym, and reads a system in any case', () => {
      const { picker } = setup();
      picker['response'].set({ ...answer, sources: [at(answer.sources, 0), agro] });
      expect(picker['sourceOf']({ sourceAcronym: 'DOID' })?.sourceName).toBe('Human Disease Ontology');
      expect(picker['sourceOf']({ sourceSystem: 'BioPortal', sourceAcronym: 'DOID' })?.sourceName).toBe(
        'Human Disease Ontology',
      );
      expect(picker['sourceOf']({ sourceSystem: 'AgroPortal', sourceAcronym: 'DOID' })?.sourceName).toBe(
        'Agronomy Disease Ontology',
      );
      expect(picker['sourceName']({ sourceSystem: 'agroportal', sourceAcronym: 'DOID' })).toBe(
        'Agronomy Disease Ontology',
      );
    });

    it('drafts a source of one system without drafting its namesake in another', () => {
      const { picker } = setup();
      picker['toggleCandidate']({ sourceSystem: 'AgroPortal', sourceAcronym: 'DOID' });
      expect(picker['isDrafted']({ sourceAcronym: 'DOID' })).toBe(false);
      expect(picker['isDrafted']({ sourceSystem: 'agroportal', sourceAcronym: 'DOID' })).toBe(true);
      picker['toggleCandidate'](bp('DOID'));
      picker['applyNarrowing']();
      expect(picker['narrowedTo']()).toEqual([{ sourceSystem: 'agroportal', sourceAcronym: 'DOID' }, bp('DOID')]);
      picker['toggleCandidate']({ sourceSystem: 'AGROPORTAL', sourceAcronym: 'DOID' });
      expect(picker['narrowingDraft']()).toEqual([bp('DOID')]);
    });
  });

  describe('editing the table', () => {
    const constraints: ControlledTermConfig[] = [
      { sourceType: 'ontology-branch', branchRootId: 'urn:a', branchRootName: 'a', sourceId: 'DOID' },
      { sourceType: 'ontology', ontologyId: 'DOID' },
      { sourceType: 'ontology-branch', branchRootId: 'urn:b', branchRootName: 'b', sourceId: 'DOID' },
      { sourceType: 'ontology-branch', branchRootId: 'urn:c', branchRootName: 'c', sourceId: 'DOID' },
    ];
    const roots = (picker: CedarEmbeddableTermPicker) =>
      picker['draft']().constraints.map((c) => (c.sourceType === 'ontology-branch' ? c.branchRootId : c.ontologyId));

    it('moves a constraint past rows of other kinds to the next of its own, and no further than the end', () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      expect(picker['adjacentConstraint'](0, 1)).toBe(2);
      expect(picker['adjacentConstraint'](2, -1)).toBe(0);
      expect(picker['adjacentConstraint'](3, 1)).toBe(-1);
      expect(picker['adjacentConstraint'](1, 1)).toBe(-1);
      expect(picker['adjacentConstraint'](0, -1)).toBe(-1);
      picker['editConstraint'](3);
      picker['actionMode'].set('delete');
      picker['moveConstraint'](0, 1);
      expect(roots(picker)).toEqual(['urn:b', 'DOID', 'urn:a', 'urn:c']);
      expect(picker['editing']()).toBeNull();
      expect(picker['actionMode']()).toBeNull();
      picker['moveConstraint'](3, 1);
      expect(roots(picker)).toEqual(['urn:b', 'DOID', 'urn:a', 'urn:c']);
    });

    it('changes the depth of the branch at a row and of nothing else', () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      picker['updateBranchDepth'](2, 4);
      picker['updateBranchDepth'](1, 4);
      expect(picker['draft']().constraints[1]).not.toHaveProperty('searchDepth');
      expect(
        picker['draft']().constraints.map((c) => (c.sourceType === 'ontology-branch' ? c.searchDepth : 'none')),
      ).toEqual([undefined, 'none', 4, undefined]);
    });

    it('edits a row by searching for its label, and the next choice replaces it', async () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      await picker['run']('melanoma');
      picker['editConstraint'](2);
      expect(picker['editing']()).toBe(2);
      expect(picker['text']()).toBe('b');
      picker['choose'](melanoma);
      expect(picker['editing']()).toBe(2);
      await picker['run'](picker['text']());
      picker['choose'](melanoma);
      expect(picker['editing']()).toBeNull();
      expect(roots(picker)).toEqual(['urn:a', 'DOID', 'DOID', 'urn:c']);
      expect(picker['draft']().constraints[2]).toMatchObject({
        sourceType: 'ontology-term',
        sourceId: `${DOID}1909`,
        ontologyName: 'Human Disease Ontology',
        iri: 'http://purl.obolibrary.org/obo/doid',
      });
    });

    it('removes a row and forgets any edit or action under way', () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      picker['actionMode'].set('delete');
      picker['editConstraint'](1);
      expect(picker['actionMode']()).toBeNull();
      picker['actionMode'].set('delete');
      picker['actionConstraint'].set(2);
      picker['selectionProblem'].set('full');
      picker['removeConstraint'](0);
      expect(picker['selectionProblem']()).toBeNull();
      expect(roots(picker)).toEqual(['DOID', 'urn:b', 'urn:c']);
      expect(picker['editing']()).toBeNull();
      expect(picker['actionMode']()).toBeNull();
      expect(picker['actionConstraint']()).toBe(0);
    });

    it('changes an action only to a whole, non-negative position, and removes one by its row', () => {
      const action = {
        action: 'move',
        termUri: 'urn:t',
        sourceUri: 'urn:a',
        source: 'DOID',
        type: 'OntologyClass',
        to: 1,
      } as const;
      const { picker } = setup({ constraintSet: { constraints, actions: [action, { ...action, termUri: 'urn:u' }] } });
      picker['updateAction'](1, { to: 0 });
      picker['updateAction'](1, { to: -1 });
      picker['updateAction'](1, { to: 2.5 });
      expect(picker['draft']().actions.map((a) => a.to)).toEqual([1, 0]);
      picker['updateAction'](0, { type: 'Value' });
      expect(at(picker['draft']().actions, 0).type).toBe('Value');
      picker['removeAction'](0);
      expect(picker['draft']().actions.map((a) => a.termUri)).toEqual(['urn:u']);
    });

    it('applies a copy of the draft, and only a valid one', () => {
      const { fixture, picker } = setup({ constraintSet: { constraints, actions: [] } });
      const emitted = vi.fn();
      picker.constraintsSelected.subscribe(emitted);
      picker['applyConstraints']();
      expect(emitted).toHaveBeenCalledWith({ constraints, actions: [] });
      expect(at(emitted.mock.calls, 0)[0]).not.toBe(picker['draft']());
      fixture.componentRef.setInput('maximumTerms', 0);
      fixture.detectChanges();
      picker['applyConstraints']();
      expect(emitted).toHaveBeenCalledTimes(1);
    });

    it('adds a chosen term with the release the author pinned, and refuses one already in the table', async () => {
      const { picker } = setup();
      await picker['run']('melanoma');
      picker['pinned'].set(new Map([['DOID', { id: 'older', effectiveDate: '2023-01-01' }]]));
      picker['hierarchies'].set(
        new Map([
          [`${picker['keyOf'](melanoma)}\u0000older`, { kind: 'found', hierarchy: tree(melanoma.termIri, 'm') }],
        ]),
      );
      picker['choose'](melanoma);
      expect(picker['draft']().constraints).toEqual([
        expect.objectContaining({ sourceId: `${DOID}1909`, version: { id: 'older', effectiveDate: '2023-01-01' } }),
      ]);
      picker['choose'](melanoma);
      expect(picker['draft']().constraints).toHaveLength(1);
      expect(picker['selectionProblem']()).not.toBeNull();
    });

    it('refuses to add past the maximum, but lets a row be replaced at it', async () => {
      const { picker } = setup({ constraintSet: { constraints: [constraints[1]], actions: [] }, maximumTerms: 1 });
      await picker['run']('melanoma');
      picker['choose'](melanoma);
      expect(picker['draft']().constraints).toHaveLength(1);
      expect(picker['selectionProblem']()).not.toBeNull();
      picker['editConstraint'](0);
      await picker['run'](picker['text']());
      picker['choose'](melanoma);
      expect(picker['draft']().constraints).toEqual([expect.objectContaining({ sourceType: 'ontology-term' })]);
      expect(picker['selectionProblem']()).toBeNull();
    });

    it('records a term removed from or moved within a constraint as an action on it', async () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      picker['actionMode'].set('move');
      picker['actionConstraint'].set(2);
      picker['actionPosition'].set(3);
      picker['choose']({ ...melanoma, termType: 'value' });
      expect(picker['draft']().actions).toEqual([
        { action: 'move', termUri: `${DOID}1909`, sourceUri: 'urn:b', source: 'DOID', type: 'Value', to: 3 },
      ]);
      expect(picker['actionMode']()).toBeNull();
      picker['actionMode'].set('delete');
      picker['actionConstraint'].set(1);
      picker['choose'](melanoma);
      expect(picker['draft']().actions[1]).toEqual({
        action: 'delete',
        termUri: `${DOID}1909`,
        sourceUri: 'DOID',
        source: 'DOID',
        type: 'OntologyClass',
      });
      expect(picker['draft']().constraints).toEqual(constraints);
    });

    it('refuses a move to a position that is not a whole number', () => {
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      picker['actionMode'].set('move');
      picker['actionPosition'].set(1.5);
      picker['choose'](melanoma);
      expect(picker['draft']().actions).toEqual([]);
      expect(picker['error']()).not.toBeNull();
      expect(picker['actionMode']()).toBe('move');
    });
  });

  describe('choosing one constraint', () => {
    it('emits a pick carrying the release pinned, the release a field fixes, or none in term mode', async () => {
      const emitted = vi.fn();
      const one = setup({ selectionMode: 'constraint' }).picker;
      one.selected.subscribe(emitted);
      one['choose'](ontology);
      expect(emitted).toHaveBeenLastCalledWith(ontology);
      expect(emitted.mock.lastCall?.[0]).not.toHaveProperty('version');
      one['pinned'].set(new Map([['DOID', { id: 'older' }]]));
      one['choose'](ontology);
      expect(emitted).toHaveBeenLastCalledWith({ ...ontology, version: { id: 'older' } });

      const fixed = setup({
        selectionMode: 'constraint',
        sources: [{ sourceAcronym: 'DOID', version: { id: 'field-release' } }],
      }).picker;
      fixed.selected.subscribe(emitted);
      fixed['pinned'].set(new Map([['DOID', { id: 'older' }]]));
      fixed['choose'](ontology);
      expect(emitted).toHaveBeenLastCalledWith({ ...ontology, version: { id: 'field-release' } });

      const latest = setup({
        selectionMode: 'constraint',
        sources: [{ sourceAcronym: 'DOID', version: 'latest' }],
      }).picker;
      latest.selected.subscribe(emitted);
      latest['choose'](ontology);
      expect(emitted).toHaveBeenLastCalledWith(ontology);

      // A default is a term, and a term records no release, even one the field fixes.
      const term = setup({
        selectionMode: 'term',
        sources: [{ sourceAcronym: 'DOID', version: { id: 'field-release' } }],
      }).picker;
      term.selected.subscribe(emitted);
      term['hierarchies'].set(
        new Map([
          [`${term['keyOf'](melanoma)}\u0000field-release`, { kind: 'found', hierarchy: tree(melanoma.termIri, 'm') }],
        ]),
      );
      term['choose'](melanoma);
      expect(emitted).toHaveBeenLastCalledWith(melanoma);
    });

    it("names a pick's source, as the constraint it becomes records it", async () => {
      const emitted = vi.fn();
      const { picker } = setup({ selectionMode: 'constraint' });
      await vi.advanceTimersByTimeAsync(1000);
      picker.selected.subscribe(emitted);
      picker['choose'](ontology);
      expect(emitted).toHaveBeenLastCalledWith({
        ...ontology,
        sourceName: 'Human Disease Ontology',
        sourceIri: 'http://purl.obolibrary.org/obo/doid',
      });
    });

    it('blocks both the visible pick and tree choices when a field changes terms within one ontology', async () => {
      const scope = (sourceId: string) => ({
        constraints: [{ sourceType: 'ontology-term', sourceId, sourceName: 'Melanoma', ontologyId: 'DOID' }],
        actions: [],
      });
      client.searchWithin.mockResolvedValue(answer);
      const { fixture, picker } = setup({ selectionMode: 'term', fieldConstraints: scope(melanoma.termIri) });
      const emitted = vi.fn();
      picker.selected.subscribe(emitted);
      await vi.advanceTimersByTimeAsync(1000);
      const group = at(picker['labelGroups'](), 0);
      picker['toggle'](group.key, group.hits);
      picker['mark'](melanoma);
      fixture.detectChanges();
      const root = (fixture.nativeElement as HTMLElement).shadowRoot!;
      const select = () => root.querySelector<HTMLButtonElement>('button.use');
      expect(select()?.disabled).toBe(false);
      fixture.componentRef.setInput('fieldConstraints', scope(DOID + '4'));
      fixture.detectChanges();
      picker['choose'](melanoma);
      picker['chooseNode'](melanoma, row('urn:uveal', 'uveal melanoma'));
      select()?.click();
      expect(emitted).not.toHaveBeenCalled();
      expect(select()?.disabled).toBe(true);
    });

    it('chooses a tree term double-clicked while its pinned release is still being checked, once it is', async () => {
      const emitted = vi.fn();
      const { picker } = setup({
        selectionMode: 'constraint',
        sources: [{ sourceAcronym: 'DOID', version: { id: 'field-release' } }],
      });
      picker.selected.subscribe(emitted);
      let answer!: (value: unknown) => void;
      client.hierarchy.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      picker['chooseNode'](melanoma, row('urn:uveal', 'uveal melanoma'));
      await vi.advanceTimersByTimeAsync(0);
      expect(emitted).not.toHaveBeenCalled();
      answer({ kind: 'found', hierarchy: tree('urn:uveal', 'uveal melanoma') });
      await vi.waitFor(() => expect(emitted).toHaveBeenCalledOnce());
      expect(emitted.mock.lastCall?.[0]).toMatchObject({ termIri: 'urn:uveal', version: { id: 'field-release' } });
    });

    it('refuses a pick from outside the sources a field is held to', () => {
      const emitted = vi.fn();
      const { picker } = setup({ selectionMode: 'constraint', sources: [{ sourceAcronym: 'NCIT' }] });
      picker.selected.subscribe(emitted);
      expect(picker['unrecordable'](ontology)).not.toBeNull();
      picker['choose'](ontology);
      expect(emitted).not.toHaveBeenCalled();
      expect(picker['unrecordable']({ ...ontology, sourceAcronym: 'NCIT' })).toBeNull();
    });
  });

  describe('more of what a step leaves behind', () => {
    const values: ValueSetHit = {
      type: 'valueSet',
      sourceSystem: 'bioportal',
      sourceAcronym: 'CEDARVS',
      termBaseIri: 'urn:sex',
      termBaseLabel: 'Sex',
    };

    it('reads a typed number, and nothing typed as no number', () => {
      const { picker } = setup();
      const typed = (value: string) => picker['numberOf']({ target: { value } } as unknown as Event);
      expect(typed(' 3 ')).toBe(3);
      expect(typed('  ')).toBeNaN();
      expect(typed('x')).toBeNaN();
    });

    it('addresses a chosen thing by the IRI its kind records, and an ontology by its own IRI', () => {
      const { picker } = setup();
      expect(picker['iriOf'](melanoma)).toBe(`${DOID}1909`);
      expect(picker['iriOf'](part)).toBe('urn:part');
      expect(picker['iriOf'](disease)).toBe(`${DOID}4`);
      expect(picker['iriOf'](values)).toBe('urn:sex');
      expect(picker['iriOf'](ontology)).toBe('');
      picker['response'].set(answer);
      expect(picker['iriOf'](ontology)).toBe('http://purl.obolibrary.org/obo/doid');
    });

    it('reads the tree of a marked branch, and closing a fold leaves its pick alone', () => {
      const { picker } = setup();
      picker['mark'](disease);
      expect(client.hierarchy).toHaveBeenCalledWith('DOID', `${DOID}4`, undefined, expect.any(AbortSignal));
      picker['toggle']('melanoma', [melanoma]);
      picker['setPick'](disease);
      picker['toggle']('melanoma', [melanoma]);
      expect(picker['expanded']()).toBeNull();
      expect(picker['picked']()).toBe(disease);
    });

    it('picks the row again when its panel closes, whatever was picked inside it', () => {
      const { picker } = setup();
      picker['mark'](melanoma);
      void picker['pickNode'](melanoma, row('urn:uveal', 'uveal melanoma'));
      picker['mark'](melanoma);
      expect(picker['picked']()).toBe(melanoma);
    });

    it('reads a tree once, and again only after a read that failed', async () => {
      const { picker } = setup();
      client.hierarchy.mockRejectedValueOnce(new Error('offline'));
      await picker['readHierarchy'](melanoma);
      expect(picker['hierarchyRefusal'](melanoma)).toEqual({ answered: false, reason: 'offline' });
      await picker['readHierarchy'](melanoma);
      expect(picker['hierarchyRefusal'](melanoma)).toBeNull();
      await picker['readHierarchy'](melanoma);
      expect(client.hierarchy).toHaveBeenCalledTimes(2);
      expect(picker['hierarchyRefusal'](disease)).toBeNull();
    });

    it('says the store answered when it holds no such term', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValueOnce({ kind: 'absent', reason: 'not held' });
      await picker['readHierarchy'](melanoma);
      expect(picker['hierarchyRefusal'](melanoma)).toEqual({ answered: true, reason: 'not held' });
    });

    it('holds a pinned value set whose release check could not be read as unchecked', async () => {
      const { picker } = setup();
      picker['pinned'].set(new Map([['CEDARVS', { id: 'old' }]]));
      client.hierarchy.mockRejectedValueOnce(new Error('offline'));
      await picker['readValueSet'](values);
      expect(picker['unrecordable'](values)).toBe('offline');
      client.hierarchy.mockResolvedValueOnce({ kind: 'found', hierarchy: tree('urn:sex', 'Sex') });
      await picker['readValueSet'](values);
      await picker['readValueSet'](values);
      expect(client.hierarchy).toHaveBeenCalledTimes(2);
      expect(picker['unrecordable'](values)).toBeNull();
    });

    it('reads a marked branch again at the release chosen for it', () => {
      const { picker } = setup();
      picker['mark'](disease);
      picker['pinTo'](disease, { id: 'older' }, 1);
      expect(client.hierarchy).toHaveBeenLastCalledWith('DOID', `${DOID}4`, 'older', expect.any(AbortSignal));
    });

    it('takes over the panel of a branch when a term from its own source is picked inside it', () => {
      const { picker } = setup();
      const inside = { ...melanoma, termIri: 'urn:inside' };
      picker['setPick'](inside);
      expect(picker['treeFocus'](disease)).toBe(inside);
      expect(picker['isPicked'](row('urn:inside', 'inside'))).toBe(true);
      picker['setPick']({ ...disease, termBaseIri: 'urn:inside' });
      expect(picker['isPicked'](row('urn:inside', 'inside'))).toBe(false);
    });

    it('records a node whose read failed as empty, and says why', async () => {
      const { picker } = setup();
      client.hierarchy.mockRejectedValueOnce(new Error('offline'));
      await picker['toggleNode']('DOID', 'urn:node');
      expect(picker['nodes']().get(picker['nodeKey']('DOID', 'urn:node'))).toBeNull();
      expect(picker['error']()).toBe('offline');
    });

    it('says why a page of children failed, and clears the notice when the next page arrives', async () => {
      const { picker } = setup();
      const key = picker['nodeKey']('DOID', 'urn:node');
      picker['nodes'].set(new Map([[key, tree('urn:node', 'node', { childCount: 3 })]]));
      client.hierarchy.mockRejectedValueOnce(new Error('offline'));
      await picker['showMore']('DOID', 'urn:node');
      expect(picker['error']()).toBe('offline');
      const next = { termIri: 'urn:a', termLabel: 'a', hasChildren: false, descendantCount: 0 };
      client.hierarchy.mockResolvedValueOnce({
        kind: 'found',
        hierarchy: tree('urn:node', 'node', { children: [next], childCount: 3 }),
      });
      await picker['showMore']('DOID', 'urn:node');
      expect(picker['error']()).toBeNull();
      expect(picker['nodes']().get(key)?.children).toEqual([next]);
    });

    it('reads on in the last open node with children left once its tree is scrolled near the end', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValueOnce({
        kind: 'found',
        hierarchy: tree(melanoma.termIri, 'melanoma', {
          children: [{ termIri: 'urn:a', termLabel: 'a', hasChildren: false, descendantCount: 0 }],
          childCount: 9,
        }),
      });
      await picker['readHierarchy'](melanoma);
      const scrolled = (scrollTop: number) =>
        ({ target: { scrollHeight: 1000, scrollTop, clientHeight: 200 } }) as unknown as Event;
      picker['onTreeScroll'](scrolled(100), melanoma);
      picker['onTreeScroll'](scrolled(600), melanoma);
      expect(client.hierarchy).toHaveBeenCalledTimes(1);
      client.hierarchy.mockResolvedValueOnce({ kind: 'found', hierarchy: tree(melanoma.termIri, 'melanoma') });
      picker['onTreeScroll'](scrolled(700), melanoma);
      expect(client.hierarchy).toHaveBeenLastCalledWith(
        'DOID',
        melanoma.termIri,
        undefined,
        expect.any(AbortSignal),
        1,
      );
    });

    it('draws a tree once until the tree, or what is read or open in it, changes', async () => {
      const { picker } = setup();
      client.hierarchy.mockResolvedValueOnce({
        kind: 'found',
        hierarchy: tree(melanoma.termIri, 'melanoma', {
          children: [{ termIri: 'urn:a', termLabel: 'a', hasChildren: true, descendantCount: 1 }],
          childCount: 1,
        }),
      });
      await picker['readHierarchy'](melanoma);
      const drawn = picker['treeRows'](melanoma);
      expect(drawn.length).toBeGreaterThan(0);
      expect(picker['treeRows'](melanoma)).toBe(drawn);
      picker['openNodes'].update((open: ReadonlySet<string>) => new Set(open).add('another node'));
      const redrawn = picker['treeRows'](melanoma);
      expect(redrawn).not.toBe(drawn);
      expect(redrawn).toEqual(drawn);
    });

    it('reads no more of a tree that shows every child', async () => {
      const { picker } = setup();
      await picker['readHierarchy'](melanoma);
      picker['onTreeScroll'](
        { target: { scrollHeight: 1000, scrollTop: 800, clientHeight: 200 } } as unknown as Event,
        melanoma,
      );
      expect(client.hierarchy).toHaveBeenCalledTimes(1);
    });

    it("fetches an ontology's releases once, and opens and closes them under its row", async () => {
      const { picker } = setup();
      const versions = [{ id: 'new' }, { id: 'old' }];
      client.search.mockResolvedValue({ ...answer, sources: [{ ...answer.sources[0], versions }] });
      await picker['openHistory']('DOID');
      expect(client.search).toHaveBeenLastCalledWith(
        {
          query: 'melanoma',
          types: ['ontology'],
          sources: [{ sourceAcronym: 'DOID' }],
          includeVersions: true,
          pageSize: 1,
        },
        expect.any(AbortSignal),
      );
      expect(picker['historyOf']('DOID')).toEqual(versions);
      expect(picker['historyOf']('NCIT')).toEqual([]);
      expect(picker['isHistoryOpen']('DOID')).toBe(true);
      expect(picker['isHistoryOpen']('NCIT')).toBe(false);
      await picker['openHistory']('DOID');
      expect(picker['isHistoryOpen']('DOID')).toBe(false);
      const asked = client.search.mock.calls.length;
      await picker['openHistory']('DOID');
      expect(client.search).toHaveBeenCalledTimes(asked);
    });

    it('says in the history why its releases could not be read, and reads them again when reopened', async () => {
      const { picker } = setup();
      const said = () => (picker['historyNoteOf']('DOID') ?? []).map((part: { text: string }) => part.text).join('');
      client.search.mockRejectedValueOnce(new Error('offline'));
      await picker['openHistory']('DOID');
      // The search succeeded, so the notice above the results says nothing of the history.
      expect(picker['error']()).toBeNull();
      expect(said()).toBe('The releases could not be read. offline Close and reopen the list to try again.');
      expect(
        picker['announcement']()
          .map((part: { text: string }) => part.text)
          .join(''),
      ).toBe(said());
      expect(picker['historyNoteOf']('NCIT')).toBeNull();
      expect(picker['historyOf']('DOID')).toEqual([]);
      await picker['openHistory']('DOID');
      const versions = [{ id: 'new' }, { id: 'old' }];
      client.search.mockResolvedValueOnce({ ...answer, sources: [{ ...answer.sources[0], versions }] });
      await picker['openHistory']('DOID');
      expect(picker['historyOf']('DOID')).toEqual(versions);
      expect(picker['historyNoteOf']('DOID')).toBeNull();
    });

    it('says in the history that the server lists no releases, and asks again when reopened', async () => {
      const { picker } = setup();
      client.search.mockResolvedValue({ ...answer, sources: [{ ...answer.sources[0], versions: [] }] });
      await picker['openHistory']('DOID');
      expect(picker['error']()).toBeNull();
      expect(picker['historyNoteOf']('DOID')).toEqual([
        { text: 'The terminology server lists no releases of DOID.', lang: null },
      ]);
      const asked = client.search.mock.calls.length;
      await picker['openHistory']('DOID');
      await picker['openHistory']('DOID');
      expect(client.search).toHaveBeenCalledTimes(asked + 1);
    });

    it('opens the narrowing panel on the filter as it stands, and asks again only for new text', async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      const ranking = {
        ...answer,
        results: { ontology: { totalCount: 1, countCapped: false, collection: [ontology] } },
      };
      client.search.mockResolvedValue(ranking);
      picker['narrowedTo'].set([bp('DOID')]);
      picker['narrowingFilter'].set('typed');
      await picker['openNarrowing']();
      expect(picker['choosingNarrowing']()).toBe(true);
      expect(picker['narrowingDraft']()).toEqual([bp('DOID')]);
      expect(picker['narrowingFilter']()).toBe('');
      expect(picker['candidates']()).toEqual([ontology]);
      const asked = client.search.mock.calls.length;
      await picker['openNarrowing']();
      expect(picker['choosingNarrowing']()).toBe(false);
      await picker['openNarrowing']();
      expect(client.search).toHaveBeenCalledTimes(asked);
      expect(picker['candidates']()).toEqual([ontology]);
    });

    it('ranks the ontologies again for another server, though the text is the same', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.search.mockResolvedValue({
        ...answer,
        results: { ontology: { totalCount: 1, countCapped: false, collection: [ontology] } },
      });
      await picker['openNarrowing']();
      await picker['openNarrowing']();
      expect(picker['choosingNarrowing']()).toBe(false);
      fixture.componentRef.setInput('terminologyBaseUrl', 'https://other.example/');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      const searched = client.search.mock.calls.length;
      await picker['openNarrowing']();
      expect(client.search).toHaveBeenCalledTimes(searched + 1);
      expect(client.search.mock.lastCall?.[0]).toMatchObject({ query: 'melanoma', types: ['ontology'] });
    });

    it('keeps the page it had when the next one fails, and says why', async () => {
      // A first page that is the whole list asks for no next one, so this one is full.
      client.search.mockResolvedValueOnce({
        ...answer,
        results: {
          class: {
            ...answer.results.class!,
            collection: Array.from({ length: 25 }, (_, i) => ({ ...melanoma, termIri: `urn:m${i}` })),
          },
        },
      });
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.search.mockRejectedValueOnce(new Error('offline'));
      await picker['loadMore']('class', true);
      expect(picker['error']()).toBe('offline');
      expect(picker['pageOf']('class')).toBe(1);
      expect(picker['searching']()).toBe(false);
      expect(picker['appendingTo']()).toBeNull();
      expect(picker['isExhausted']('class')).toBe(false);
    });

    it('asks for no page without a query', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      const asked = client.search.mock.calls.length;
      picker['text'].set('  ');
      fixture.detectChanges();
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(asked);
    });

    it("shows a constraint's hash from an earlier answer once the current one no longer names its source", () => {
      const { fixture, picker } = setup();
      picker['response'].set(answer);
      TestBed.tick();
      picker['response'].set({ ...answer, sources: [] });
      TestBed.tick();
      expect(picker['constraintVersion']({ sourceType: 'ontology', ontologyId: 'DOID' })?.id).toBe('current-hash');
      expect(
        picker['constraintVersion']({ sourceType: 'ontology', ontologyId: 'DOID', sourceSystem: 'ols' }),
      ).toBeUndefined();
      fixture.componentRef.setInput('constraintSet', {
        constraints: [
          { sourceType: 'ontology', ontologyId: 'DOID' },
          { sourceType: 'ontology', ontologyId: 'HP' },
        ],
        actions: [],
      });
      fixture.detectChanges();
      expect(picker['constraintVersions']().map((version) => version?.id)).toEqual(['current-hash', undefined]);
    });

    it('refuses what the table cannot record, and says which rule refused it', () => {
      const action = setup({ termTypes: ['class', 'ontology'] }).picker;
      action['actionMode'].set('delete');
      expect(action['unrecordable'](ontology)).not.toBeNull();
      expect(action['unrecordable'](melanoma)).toBeNull();
      const classes = setup({ termTypes: ['class'] }).picker;
      expect(classes['unrecordable'](ontology)).not.toBeNull();
      expect(classes['unrecordable'](melanoma)).toBeNull();
      const misconfigured = setup({ maximumTerms: 0 }).picker;
      expect(misconfigured['unrecordable'](melanoma)).not.toBeNull();
      expect(misconfigured['unrecordable'](null)).not.toBeNull();
      const two = setup({ sources: [{ sourceAcronym: 'NCIT' }, { sourceAcronym: 'DOID' }] }).picker;
      two['scopeIndex'].set(1);
      expect(two['unrecordable'](melanoma)).toBeNull();
      const open = setup().picker;
      open['pinned'].set(
        new Map([
          ['DOID', { id: 'old' }],
          ['RO', { id: 'old' }],
        ]),
      );
      expect(open['unrecordable'](ontology)).toBeNull();
      expect(open['unrecordable'](part)).toBeNull();
      expect(open['unrecordable'](null)).toBeNull();
      expect(open['selectionBlocked']()).toBeNull();
    });

    it('chooses nothing once the picker is gone, or while its draft is not a set', () => {
      const emitted = vi.fn();
      const { fixture, picker } = setup({ selectionMode: 'constraint' });
      picker.selected.subscribe(emitted);
      fixture.componentRef.setInput('constraintSet', { constraints: null, actions: [] });
      fixture.detectChanges();
      picker['choose'](ontology);
      expect(emitted).not.toHaveBeenCalled();
      fixture.componentRef.setInput('constraintSet', { constraints: [], actions: [] });
      fixture.detectChanges();
      fixture.destroy();
      picker['choose'](ontology);
      expect(emitted).not.toHaveBeenCalled();
    });

    it('records an action only for a term, at a whole position, of a constraint that names its source', () => {
      const constraints: ControlledTermConfig[] = [{ sourceType: 'ontology-branch', branchRootId: 'urn:a' }];
      const { picker } = setup({ constraintSet: { constraints, actions: [] } });
      picker['actionMode'].set('move');
      picker['actionPosition'].set(-1);
      picker['choose'](melanoma);
      expect(picker['error']()).not.toBeNull();
      picker['actionPosition'].set(0);
      picker['choose']({ ...disease, sourceAcronym: 'DOID' });
      expect(picker['draft']().actions).toEqual([]);
      picker['actionConstraint'].set(3);
      picker['error'].set(null);
      picker['choose'](melanoma);
      expect(picker['draft']().actions).toEqual([]);
      expect(picker['error']()).not.toBeNull();
      expect(picker['actionMode']()).toBe('move');
    });

    it('closes an unread opened node when a release step supersedes its read', async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      const nodeTree = { sourceAcronym: 'DOID', termIri: 'urn:anc', termLabel: 'ancestor', childCount: 0 };
      let finish!: (outcome: { kind: 'found'; hierarchy: typeof nodeTree }) => void;
      client.hierarchy.mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const key = picker['nodeKey']('DOID', 'urn:anc');
      const opening = picker['openNode']('DOID', 'urn:anc');
      expect(picker['openNodes']().has(key)).toBe(true);
      // Step to another release before the read returns, superseding the operation.
      picker['pinned'].set(new Map([['DOID', { id: 'older' }]]));
      finish({ kind: 'found', hierarchy: nodeTree });
      await opening;
      expect(picker['openNodes']().has(key)).toBe(false);
    });

    it('loads narrowing candidates even after an earlier query aborted inFlight during debounce', async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      picker['text'].set('melanoma');
      picker['inFlight']?.abort();
      client.search.mockResolvedValueOnce({
        query: 'melanoma',
        sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: true }],
        results: {
          ontology: { totalCount: 1, countCapped: false, page: 1, pageSize: 200, collection: [ontology] },
        },
      });
      await picker['loadCandidates']();
      expect(picker['candidates']()).toHaveLength(1);
    });

    it('deduplicates overlapping hits when appending the next page and marks failed page operations', async () => {
      const firstPage = Array.from({ length: 25 }, (_, i) => ({ ...melanoma, termIri: `urn:m${i}` }));
      client.search.mockResolvedValueOnce({
        ...answer,
        results: { class: { ...answer.results.class!, collection: firstPage, pageSize: 25 } },
      });
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.search.mockResolvedValueOnce({
        ...answer,
        results: {
          class: {
            ...answer.results.class!,
            page: 2,
            pageSize: 25,
            collection: [firstPage[24]!, { ...melanoma, termIri: 'urn:m25' }],
          },
        },
      });
      await picker['loadMore']('class');
      const collected = picker['response']()!.results.class!.collection;
      expect(collected).toHaveLength(26);
    });

    it('aborts an in-flight release hierarchy request when stepping to another release', async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      let firstSignal: AbortSignal | undefined;
      client.hierarchy.mockImplementationOnce((_a, _i, _v, signal) => {
        firstSignal = signal;
        return new Promise(() => undefined);
      });
      client.hierarchy.mockResolvedValueOnce({
        kind: 'found',
        hierarchy: { sourceAcronym: 'DOID', termIri: melanoma.termIri, termLabel: 'melanoma', childCount: 0 },
      });
      picker['mark'](melanoma);
      expect(firstSignal?.aborted).toBe(false);
      picker['pinTo'](melanoma, { id: 'older', declaredVersion: '2025' }, 1);
      expect(firstSignal?.aborted).toBe(true);
    });

    it('re-announces a cached absent release refusal when re-marking the row', async () => {
      const { picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      picker['pinned'].set(new Map([['DOID', { id: 'older' }]]));
      client.hierarchy.mockResolvedValueOnce({ kind: 'absent', reason: { key: 'errors.termAbsent' } });
      picker['mark'](melanoma);
      await vi.waitFor(() => expect(picker['announcement']().length).toBeGreaterThan(0));
      picker['announcement'].set([]);
      picker['marked'].set(null);
      picker['mark'](melanoma);
      expect(picker['announcement']().length).toBeGreaterThan(0);
    });
  });

  describe('the narrowing panel beside a short or failed ranking', () => {
    const ranking = (collection: OntologyHit[]): SearchResponse => ({
      ...answer,
      results: { ontology: { totalCount: collection.length, countCapped: false, page: 1, pageSize: 25, collection } },
    });
    const noneHolds = 'No ontology holds a term matching that search.';
    const panelText = (fixture: { nativeElement: HTMLElement; detectChanges(): void }) => {
      fixture.detectChanges();
      return fixture.nativeElement.shadowRoot?.querySelector('.candidates')?.textContent ?? '';
    };

    it('chooses an ontology by name or acronym before searching for terms', async () => {
      const { fixture, picker } = setup({ query: '' });
      await picker['openNarrowing']();
      client.search.mockResolvedValue(ranking([{ ...ontology, sourceAcronym: 'OTHER' }, ontology]));
      for (const text of ['disease', 'doid']) {
        picker['narrowingFilter'].set(text);
        fixture.detectChanges();
        await vi.advanceTimersByTimeAsync(500);
        expect(picker['panelRows']().map((row) => row.name)).toEqual(['Human Disease Ontology']);
      }
      picker['toggleCandidate'](ontology);
      expect(picker['narrowedTo']()).toEqual([]);
      picker['applyNarrowing']();
      client.search.mockResolvedValue(answer);
      picker['text'].set('melanoma');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.search).toHaveBeenCalledWith(
        expect.objectContaining({ query: 'melanoma', sources: [{ sourceAcronym: 'DOID' }] }),
        expect.any(AbortSignal),
      );
    });

    it('keeps the ranking of a two-character query that the search then declines', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.search.mockResolvedValue(ranking([ontology]));
      picker['text'].set('ce');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(100);
      await picker['openNarrowing']();
      expect(picker['candidates']()).toEqual([ontology]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(picker['error']()).toMatchObject({ key: expect.stringContaining('corpusQueryTooShort') });
      expect(picker['candidates']()).toEqual([ontology]);
      expect(panelText(fixture)).toContain('DOID');
    });

    it('finishes the ranking of a two-character query that is still in the air when the search declines', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      let deliver!: (response: SearchResponse) => void;
      client.search.mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)));
      picker['text'].set('ce');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(100);
      const opening = picker['openNarrowing']();
      await vi.advanceTimersByTimeAsync(1000);
      expect(panelText(fixture)).not.toContain(noneHolds);
      deliver(ranking([ontology]));
      await opening;
      expect(picker['candidates']()).toEqual([ontology]);
      expect(panelText(fixture)).toContain('DOID');
    });

    it('says no ontology holds a match only once a ranking for the text has come back', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      client.search.mockRejectedValueOnce(new Error('HTTP 503'));
      await picker['openNarrowing']();
      expect(picker['error']()).not.toBeNull();
      expect(panelText(fixture)).not.toContain(noneHolds);
      picker['closeNarrowing']();
      client.search.mockResolvedValueOnce(ranking([]));
      await picker['openNarrowing']();
      expect(panelText(fixture)).toContain(noneHolds);
    });
  });

  describe('what asks the question again', () => {
    // Term types fix the tabs, so a change of mode leaves them as they were.
    const full: SearchResponse = {
      ...answer,
      results: {
        class: {
          ...answer.results.class!,
          totalCount: 100,
          collection: Array.from({ length: 25 }, (_, i) => ({ ...melanoma, termIri: `urn:m${i}` })),
        },
      },
    };

    it('answers the question again when the mode changes with the tabs left as they were', async () => {
      client.search.mockResolvedValue(full);
      const { fixture, picker } = setup({ selectionMode: 'constraints', termTypes: ['class'] });
      await vi.advanceTimersByTimeAsync(1000);
      fixture.componentRef.setInput('selectionMode', 'term');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      expect(picker['tabs']()).toEqual(['class']);
      expect(picker['answerIsCurrent']()).toBe(true);
      expect(picker['searching']()).toBe(false);
      const asked = client.search.mock.calls.length;
      await picker['loadMore']('class');
      expect(client.search).toHaveBeenCalledTimes(asked + 1);
      expect(client.search.mock.lastCall?.[0]).toMatchObject({ page: 2, types: ['class'] });
    });

    it('answers the question when the mode changes while its search is in the air', async () => {
      let deliver!: (response: SearchResponse) => void;
      client.search.mockResolvedValue(full).mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)));
      const { fixture, picker } = setup({ selectionMode: 'constraints', termTypes: ['class'] });
      await vi.advanceTimersByTimeAsync(300);
      expect(picker['searching']()).toBe(true);
      fixture.componentRef.setInput('selectionMode', 'term');
      fixture.detectChanges();
      deliver(full);
      await vi.advanceTimersByTimeAsync(1000);
      expect(picker['searching']()).toBe(false);
      expect(picker['answerIsCurrent']()).toBe(true);
      expect(picker['response']()?.results.class?.collection).toHaveLength(25);
    });

    it('keeps the answer and the open group when only white space is typed after the query', async () => {
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.search).toHaveBeenCalledOnce();
      picker['toggle']('melanoma', [melanoma]);
      picker['text'].set('melanoma ');
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.search).toHaveBeenCalledOnce();
      expect(picker['expanded']()).toBe('melanoma');
      expect(picker['answerIsCurrent']()).toBe(true);
    });

    it('keeps the search in the air when only white space is typed after the query', async () => {
      let deliver!: (response: SearchResponse) => void;
      client.search.mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)));
      const { fixture, picker } = setup();
      await vi.advanceTimersByTimeAsync(300);
      expect(client.search).toHaveBeenCalledOnce();
      const signal = at(client.search.mock.calls, 0)[1] as AbortSignal;
      picker['text'].set('melanoma  ');
      fixture.detectChanges();
      expect(signal.aborted).toBe(false);
      deliver(answer);
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.search).toHaveBeenCalledOnce();
      expect(picker['response']()).toBe(answer);
      expect(picker['searching']()).toBe(false);
    });
  });
});
