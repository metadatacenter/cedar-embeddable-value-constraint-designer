import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient, HierarchyOutcome } from './search/terminology-client';
import { ControlledTermConfig } from './search/constraint-set';
import { BranchHit, ClassHit, Hierarchy, SearchResponse, ValueSetHit } from './search/search-types';
import { phrase } from './i18n/localization';
import { hierarchyRows } from './search/hierarchy-rows';
import { validHierarchy, validSearchResponse } from './search/response-validation';
import { validIri } from './search/constraint-validation';

const term: ClassHit = {
  type: 'class',
  sourceSystem: 'bioportal',
  sourceAcronym: 'TEST',
  termIri: 'urn:term',
  termLabel: 'Term',
  termType: 'class',
  obsolete: false,
  hasChildren: true,
  descendantCount: 100,
};
const tree: Hierarchy = {
  sourceAcronym: 'TEST',
  termIri: 'urn:term',
  termLabel: 'Term',
  children: [],
  childCount: 0,
  descendantCount: 0,
};
const response = (label: string): SearchResponse => ({
  query: 'term',
  sources: [],
  results: {
    class: { collection: [{ ...term, termLabel: label }], totalCount: 1, countCapped: false, page: 1, pageSize: 25 },
  },
});
/** An answer whose first page is full, as the server sends every page but the last. */
const fullResponse = (label: string): SearchResponse => ({
  ...response(label),
  results: {
    class: {
      ...response(label).results.class!,
      collection: Array.from({ length: 25 }, (_, i) => ({
        ...term,
        termIri: `urn:term${i}`,
        termLabel: `${label} ${i}`,
      })),
    },
  },
});
function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('picker state transition matrix', () => {
  const client = { setBaseUrl: vi.fn(), search: vi.fn(), hierarchy: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    client.search.mockReset().mockResolvedValue(response('Current'));
    client.hierarchy.mockReset().mockResolvedValue({ kind: 'found', hierarchy: tree });
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });
  function setup() {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    fixture.componentRef.setInput('query', 'term');
    fixture.detectChanges();
    return { fixture, picker: fixture.componentInstance };
  }

  for (const transition of ['query', 'endpoint', 'source', 'types', 'replacement', 'destroy']) {
    for (const failure of [false, true])
      for (const oldFirst of [false, true]) {
        it(`ignores old ${failure ? 'failure' : 'success'} after ${transition}, old first=${oldFirst}`, async () => {
          const { fixture, picker } = setup();
          const old = deferred<SearchResponse>(),
            current = deferred<SearchResponse>();
          // Deliberately ignore AbortSignal: a completed transport or a host adapter can still settle.
          client.search.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
          const before = picker['run']('term');
          if (transition === 'query') fixture.componentRef.setInput('query', 'new term');
          if (transition === 'endpoint') fixture.componentRef.setInput('terminologyBaseUrl', 'https://new.example/');
          if (transition === 'source') fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NEW' }]);
          if (transition === 'types') fixture.componentRef.setInput('termTypes', ['class']);
          if (transition === 'destroy') fixture.destroy();
          else fixture.detectChanges();
          const after = transition === 'destroy' ? Promise.resolve() : picker['run'](picker['text']());
          const settleOld = () => (failure ? old.reject(new Error('obsolete')) : old.resolve(response('Obsolete')));
          if (oldFirst) {
            settleOld();
            await before;
            if (transition !== 'destroy') expect(picker['searching']()).toBe(true);
          }
          current.resolve(response('Current'));
          await after;
          if (!oldFirst) {
            settleOld();
            await before;
          }
          if (transition !== 'destroy') {
            expect(picker['response']()?.results.class?.collection[0]).toMatchObject({ termLabel: 'Current' });
            expect(picker['error']()).toBeNull();
            expect(picker['searching']()).toBe(false);
          } else expect(picker['response']()).toBeNull();
        });
      }
  }

  const constraints: ControlledTermConfig[] = [
    { sourceType: 'ontology', ontologyId: 'TEST' },
    { sourceType: 'ontology-term', sourceId: 'urn:term' },
    { sourceType: 'ontology-branch', branchRootId: 'urn:branch', searchDepth: 0 },
    { sourceType: 'value-set', sourceId: 'urn:values' },
    {
      sourceType: 'ontology-property',
      sourceId: 'urn:property',
      ontologyId: 'TEST',
      sourceName: 'Property',
      propertyKind: 'object',
    },
  ];
  for (const constraint of constraints)
    for (const defect of ['identifier', 'version', 'duplicate', 'disabled', 'maximum']) {
      it(`reports and recovers ${constraint.sourceType}/${defect} without mutating the host`, () => {
        const { fixture, picker } = setup();
        const bad = { ...constraint, ...(defect === 'version' ? { version: { id: '' } } : {}) };
        if (defect === 'identifier') {
          if (bad.sourceType === 'ontology') bad.ontologyId = '';
          else if (bad.sourceType === 'ontology-branch') bad.branchRootId = 'bad iri';
          else bad.sourceId = 'bad iri';
        }
        const incoming = {
          constraints: defect === 'duplicate' || defect === 'maximum' ? [bad, { ...bad }] : [bad],
          actions: [],
        };
        const saved = structuredClone(incoming);
        fixture.componentRef.setInput('constraintSet', incoming);
        if (defect === 'disabled') fixture.componentRef.setInput('termTypes', []);
        if (defect === 'maximum') fixture.componentRef.setInput('maximumTerms', 1);
        fixture.detectChanges();
        const emitted = vi.fn();
        picker.constraintsSelected.subscribe(emitted);
        expect(picker.validationReport().length).toBeGreaterThan(0);
        picker['applyConstraints']();
        expect(emitted).not.toHaveBeenCalled();
        while (picker['draft']().constraints.length) picker['removeConstraint'](0);
        fixture.detectChanges();
        expect(picker.validationReport()).toEqual([]);
        picker['applyConstraints']();
        expect(emitted).toHaveBeenCalledWith({ constraints: [], actions: [] });
        expect(incoming).toEqual(saved);
      });
    }

  for (const depth of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    it(`keeps rejected depth ${depth} visible to validation until corrected`, () => {
      const { fixture, picker } = setup();
      fixture.componentRef.setInput('constraintSet', { constraints: [constraints[2]], actions: [] });
      fixture.detectChanges();
      picker['updateBranchDepth'](0, depth);
      expect(picker.validationReport()).toContainEqual({ path: 'constraints/0', row: 1, code: 'depth' });
      picker['updateBranchDepth'](0, 3);
      expect(picker.validationReport()).toEqual([]);
      expect(picker['draft']().constraints[0]).toMatchObject({ searchDepth: 3 });
    });
  }

  for (const incoming of [
    null,
    {},
    { constraints: null, actions: [] },
    { constraints: [null], actions: [] },
    { constraints: [], actions: [null] },
    { constraints: [], actions: [{ action: 'move', to: -1 }] },
  ]) {
    it(`renders invalid incoming data and recovers on replacement: ${JSON.stringify(incoming)}`, () => {
      const { fixture, picker } = setup();
      fixture.componentRef.setInput('constraintSet', incoming);
      fixture.detectChanges();
      expect(picker.validationReport().length).toBeGreaterThan(0);
      const emitted = vi.fn();
      picker.constraintsSelected.subscribe(emitted);
      picker['applyConstraints']();
      expect(emitted).not.toHaveBeenCalled();
      fixture.componentRef.setInput('constraintSet', { constraints: [constraints[0]], actions: [] });
      fixture.detectChanges();
      expect(picker.validationReport()).toEqual([]);
      picker['applyConstraints']();
      expect(emitted).toHaveBeenCalledOnce();
    });
  }

  for (const failure of [false, true])
    for (const depth of [1, 3, 8]) {
      it(`does not install a depth-${depth} hierarchy from another release, failed=${failure}`, async () => {
        const { picker } = setup();
        const old = deferred<HierarchyOutcome>();
        client.hierarchy.mockReturnValueOnce(old.promise);
        picker['setPins'](new Map([['TEST', { id: 'old' }]]));
        const before = picker['readHierarchy'](term);
        picker['setPins'](new Map([['TEST', { id: 'new' }]]));
        const currentTree = {
          ...tree,
          path: Array.from({ length: depth }, (_, i) => ({ termIri: `urn:parent:${i}`, termLabel: `Parent ${i}` })),
        };
        client.hierarchy.mockResolvedValueOnce({ kind: 'found', hierarchy: currentTree });
        await picker['readHierarchy'](term);
        if (failure) old.reject(new Error('old hierarchy'));
        else old.resolve({ kind: 'found', hierarchy: { ...tree, termLabel: 'Obsolete' } });
        await before;
        expect(picker['hierarchyOf'](term)).toEqual(currentTree);
        expect([...picker['nodes']().values()]).toEqual([currentTree]);
      });
    }

  it('counts a branch in the release its row names, and reads that release as its group opens', async () => {
    const { fixture, picker } = setup();
    const branch: BranchHit = {
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'TEST',
      termBaseIri: 'urn:term',
      termBaseLabel: 'Term',
      descendantCount: 12220,
      obsolete: false,
    };
    client.search.mockResolvedValue({
      query: 'term',
      sources: [],
      results: { branch: { collection: [branch], totalCount: 1, countCapped: false, page: 1, pageSize: 25 } },
    });
    await picker['run']('term');
    picker['activeTab'].set('branch');
    picker['toggle']('Term', [branch]);
    TestBed.tick();
    expect(client.hierarchy, 'an unpinned row needs nothing the search did not say').not.toHaveBeenCalled();
    expect(picker['descendantsOf'](branch)).toBe(12220);

    client.hierarchy.mockResolvedValue({ kind: 'found', hierarchy: { ...tree, descendantCount: 12000 } });
    picker['setPins'](new Map([['TEST', { id: 'older' }]]));
    TestBed.tick();
    await vi.waitFor(() => expect(picker['descendantsOf'](branch)).toBe(12000));
    expect(client.hierarchy).toHaveBeenCalledWith('TEST', 'urn:term', 'older', expect.any(AbortSignal));
    expect(picker['selection']()?.descendants, 'the selected branch says the same').toBe(12000);
    fixture.destroy();
  });

  it('tells pinned twins apart by the parents their own release records', async () => {
    const { fixture, picker } = setup();
    const twin = (iri: string, parent: string): BranchHit => ({
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'TEST',
      termBaseIri: iri,
      termBaseLabel: 'Term',
      descendantCount: 1,
      obsolete: false,
      path: [{ termIri: `urn:${parent}`, termLabel: parent }],
    });
    const a = twin('urn:a', 'Thoracic');
    const b = twin('urn:b', 'Abdominal');
    client.search.mockResolvedValue({
      query: 'term',
      sources: [],
      results: { branch: { collection: [a, b], totalCount: 2, countCapped: false, page: 1, pageSize: 25 } },
    });
    await picker['run']('term');
    picker['activeTab'].set('branch');
    picker['toggle']('Term', [a, b]);
    TestBed.tick();
    expect(picker['distinguisher']([a, b], a)).toBe('under Thoracic');

    client.hierarchy.mockImplementation(async (_acronym: string, iri: string): Promise<HierarchyOutcome> => {
      const parent = iri === 'urn:a' ? 'Cardiovascular' : 'Digestive';
      return {
        kind: 'found',
        hierarchy: { ...tree, termIri: iri, path: [{ termIri: `urn:${parent}`, termLabel: parent }] },
      };
    });
    picker['setPins'](new Map([['TEST', { id: 'older' }]]));
    TestBed.tick();
    await vi.waitFor(() => expect(picker['distinguisher']([a, b], a)).toBe('under Cardiovascular'));
    expect(picker['distinguisher']([a, b], b)).toBe('under Digestive');
    fixture.destroy();
  });

  it('reads a pinned term row as its group opens where the pick waits on it or a twin needs its parent', async () => {
    const { fixture, picker } = setup();
    const named = (iri: string, label: string, acronym = 'TEST'): ClassHit => ({
      ...term,
      sourceAcronym: acronym,
      termIri: iri,
      termLabel: label,
      path: [{ termIri: `${iri}:parent`, termLabel: `Parent of ${iri}` }],
    });
    const single = named('urn:single', 'Single');
    const twins = [named('urn:x1', 'Twin'), named('urn:x2', 'Twin'), named('urn:o1', 'Twin', 'OTHER')];
    client.search.mockResolvedValue({
      query: 'term',
      sources: [],
      results: { class: { collection: [single, ...twins], totalCount: 4, countCapped: false, page: 1, pageSize: 25 } },
    });
    await picker['run']('term');
    const older = new Map([['TEST', { id: 'older' }]]);
    picker['activeTab'].set('class');
    picker['toggle']('Single', [single]);
    picker['setPins'](older);
    TestBed.tick();
    // A row with no twin shows nothing its release changes, but opening the group picks it, and a
    // pick in a pinned source is recorded only once its release is known to hold it.
    expect(picker['picked']()).toEqual(single);
    await vi.waitFor(() => expect(picker['unrecordable'](single)).toBeNull());
    expect(client.hierarchy).toHaveBeenCalledTimes(1);
    expect(client.hierarchy).toHaveBeenCalledWith('TEST', 'urn:single', 'older', expect.any(AbortSignal));

    picker['toggle']('Twin', twins);
    picker['setPins'](older);
    TestBed.tick();
    // The first twin is both the pick and a twin, and is read once for the two.
    await vi.waitFor(() => expect(client.hierarchy).toHaveBeenCalledTimes(3));
    expect(client.hierarchy).toHaveBeenCalledWith('TEST', 'urn:x1', 'older', expect.any(AbortSignal));
    expect(client.hierarchy).toHaveBeenCalledWith('TEST', 'urn:x2', 'older', expect.any(AbortSignal));
    expect(client.hierarchy.mock.calls.filter(([, iri]) => iri === 'urn:x1')).toHaveLength(1);
    fixture.destroy();
  });

  it('keeps a chosen release to the group it was chosen in, and to the answer', async () => {
    const { fixture, picker } = setup();
    const named = (iri: string, label: string): ClassHit => ({ ...term, termIri: iri, termLabel: label });
    const asthma = named('urn:asthma', 'Asthma');
    const influenza = named('urn:influenza', 'Influenza');
    client.search.mockResolvedValue({
      query: 'term',
      sources: [],
      results: {
        class: { collection: [asthma, influenza], totalCount: 2, countCapped: false, page: 1, pageSize: 25 },
      },
    });
    await picker['run']('term');
    picker['activeTab'].set('class');
    picker['toggle']('Asthma', [asthma]);
    picker['pinTo'](asthma, { id: 'older' }, 1);
    await vi.waitFor(() => expect(picker['unrecordable'](asthma)).toBeNull());
    expect(picker['pinOf'](asthma)).toEqual({ id: 'older' });

    picker['toggle']('Influenza', [influenza]);
    TestBed.tick();
    expect(picker['picked']()).toEqual(influenza);
    expect(picker['pinOf'](influenza)).toBeUndefined();
    expect(client.hierarchy).not.toHaveBeenCalledWith('TEST', 'urn:influenza', 'older', expect.anything());

    // The group it was chosen in still has it, open or closed, and its tree needs no second read.
    picker['toggle']('Asthma', [asthma]);
    TestBed.tick();
    expect(picker['pinOf'](asthma)).toEqual({ id: 'older' });
    expect(picker['unrecordable'](asthma)).toBeNull();
    picker['toggle']('Asthma', [asthma]);
    TestBed.tick();
    expect(picker['pinOf'](asthma)).toEqual({ id: 'older' });
    expect(client.hierarchy.mock.calls.filter(([, iri]) => iri === 'urn:asthma')).toHaveLength(1);

    await picker['run']('term');
    picker['toggle']('Asthma', [asthma]);
    expect(picker['pinOf'](asthma)).toBeUndefined();
    fixture.destroy();
  });

  it('reads the tree again for a row whose read another group interrupted', async () => {
    const { fixture, picker } = setup();
    const asthma: ClassHit = { ...term, termIri: 'urn:asthma', termLabel: 'Asthma' };
    const influenza: ClassHit = { ...term, termIri: 'urn:influenza', termLabel: 'Influenza' };
    client.search.mockResolvedValue({
      query: 'term',
      sources: [],
      results: {
        class: { collection: [asthma, influenza], totalCount: 2, countCapped: false, page: 1, pageSize: 25 },
      },
    });
    await picker['run']('term');
    picker['activeTab'].set('class');
    picker['toggle']('Asthma', [asthma]);
    let answer: (() => void) | undefined;
    const found = await client.hierarchy('TEST', 'urn:asthma', 'older', new AbortController().signal);
    client.hierarchy.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(found))));
    picker['pinTo'](asthma, { id: 'older' }, 1);
    picker['toggle']('Influenza', [influenza]);
    TestBed.tick();
    answer?.();
    await Promise.resolve();
    picker['toggle']('Asthma', [asthma]);
    TestBed.tick();
    await vi.waitFor(() => expect(picker['unrecordable'](asthma)).toBeNull());
    fixture.destroy();
  });

  for (const kind of ['absent', 'failed'] as const) {
    it(`blocks an unverified pinned term and can retry ${kind}`, async () => {
      const { picker } = setup();
      picker['setPins'](new Map([['TEST', { id: 'release' }]]));
      expect(picker['unrecordable'](term)).not.toBeNull();
      client.hierarchy.mockResolvedValueOnce({ kind, reason: 'cannot verify' });
      await picker['readHierarchy'](term);
      expect(picker['unrecordable'](term)).toBe('cannot verify');
      // Failed reads are retryable; absence requires choosing a different release.
      if (kind === 'absent') picker['setPins'](new Map([['TEST', { id: 'other' }]]));
      await picker['readHierarchy'](term);
      expect(picker['unrecordable'](term)).toBeNull();
    });
  }

  /*
   * A value set pinned to a release is held to that release, as a class or branch is. It was recorded
   * with its release at once and never checked, so a release without the value set went into the
   * template and resolved to no values.
   */
  const valueSet: ValueSetHit = {
    type: 'valueSet',
    sourceSystem: 'bioportal',
    sourceAcronym: 'TEST',
    termBaseIri: 'urn:values',
    termBaseLabel: 'Values',
    termCount: 3,
  };

  it('records an unpinned value set without asking its release', () => {
    const { picker } = setup();
    picker['mark'](valueSet);
    expect(client.hierarchy, 'an unpinned constraint records no release to check').not.toHaveBeenCalled();
    expect(picker['unrecordable'](valueSet)).toBeNull();
  });

  it('checks a pinned value set against its release before it can be recorded', async () => {
    const { fixture, picker } = setup();
    // One constraint, so a pick is emitted rather than added to a table.
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.detectChanges();
    const emitted = vi.fn();
    picker.selected.subscribe(emitted);
    picker['setPins'](new Map([['TEST', { id: 'old' }]]));
    const absent = deferred<HierarchyOutcome>();
    client.hierarchy.mockReturnValueOnce(absent.promise);
    picker['mark'](valueSet);
    expect(client.hierarchy).toHaveBeenCalledWith(
      'TEST',
      'urn:values',
      'old',
      expect.any(AbortSignal),
      undefined,
      'valueSet',
    );
    // The class and branch sentences, said of the value set while its release is read and after.
    expect(picker['unrecordable'](valueSet)).toEqual(phrase('errors.checkingRelease'));
    picker['choose'](valueSet);
    expect(emitted, 'a value set its release was not yet asked about was recorded').not.toHaveBeenCalled();
    absent.resolve({ kind: 'absent', reason: 'Release old of TEST does not contain urn:values.' });
    await vi.waitFor(() =>
      expect(picker['unrecordable'](valueSet)).toBe('Release old of TEST does not contain urn:values.'),
    );
    picker['choose'](valueSet);
    expect(emitted, 'a value set its release lacks was recorded').not.toHaveBeenCalled();

    // Stepping to a release that holds it asks again, and the pick then carries that release.
    client.hierarchy.mockResolvedValueOnce({ kind: 'found', hierarchy: { ...tree, termIri: 'urn:values' } });
    picker['pinTo'](valueSet, { id: 'new' }, 1);
    expect(client.hierarchy).toHaveBeenLastCalledWith(
      'TEST',
      'urn:values',
      'new',
      expect.any(AbortSignal),
      undefined,
      'valueSet',
    );
    await vi.waitFor(() => expect(picker['unrecordable'](valueSet)).toBeNull());
    picker['choose'](valueSet);
    expect(emitted).toHaveBeenCalledWith({ ...valueSet, version: { id: 'new' } });
  });

  it('lets a pinned value set be retried after a read that failed', async () => {
    const { picker } = setup();
    picker['setPins'](new Map([['TEST', { id: 'release' }]]));
    client.hierarchy.mockResolvedValueOnce({ kind: 'failed', reason: 'offline' });
    await picker['readValueSet'](valueSet);
    expect(picker['unrecordable'](valueSet)).toBe('offline');
    await picker['readValueSet'](valueSet);
    expect(picker['unrecordable'](valueSet)).toBeNull();
  });

  for (const failure of [false, true])
    for (const operation of ['page', 'candidates', 'history']) {
      it(`keeps a replacement search intact after stale ${operation} ${failure ? 'failure' : 'success'}`, async () => {
        const { fixture, picker } = setup();
        // A first page that is the whole list asks for no next one.
        if (operation === 'page') client.search.mockResolvedValueOnce(fullResponse('Current'));
        await picker['run']('term');
        const old = deferred<SearchResponse>();
        client.search.mockReturnValueOnce(old.promise);
        const pending =
          operation === 'page'
            ? picker['loadMore']('class')
            : operation === 'candidates'
              ? picker['loadCandidates']()
              : picker['openHistory']('TEST');
        fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NEW' }]);
        fixture.detectChanges();
        const current = deferred<SearchResponse>();
        client.search.mockReturnValueOnce(current.promise);
        const replacement = picker['run']('term');
        if (failure) old.reject(new Error('obsolete'));
        else old.resolve(response('Obsolete'));
        await pending;
        expect(picker['searching']()).toBe(true);
        expect(picker['error']()).toBeNull();
        current.resolve(response('Current'));
        await replacement;
        expect(picker['response']()).toEqual(response('Current'));
        expect(picker['appendingTo']()).toBeNull();
      });
    }

  for (const failed of [false, true])
    it(`allows retry of child paging without duplicates, failed=${failed}`, async () => {
      const { picker } = setup();
      picker['nodes'].set(new Map([[picker['nodeKey']('TEST', 'urn:term'), tree]]));
      const pending = deferred<HierarchyOutcome>();
      client.hierarchy.mockReturnValueOnce(pending.promise);
      const first = picker['showMore']('TEST', 'urn:term');
      await picker['showMore']('TEST', 'urn:term');
      expect(client.hierarchy).toHaveBeenCalledTimes(1);
      const child = { termIri: 'urn:child', termLabel: 'Child', hasChildren: false, descendantCount: 0 };
      if (failed) pending.reject(new Error('offline'));
      else pending.resolve({ kind: 'found', hierarchy: { ...tree, children: [child] } });
      await first;
      if (failed) {
        client.hierarchy.mockResolvedValueOnce({ kind: 'found', hierarchy: { ...tree, children: [child] } });
        await picker['showMore']('TEST', 'urn:term');
      }
      expect(picker['nodes']().get(picker['nodeKey']('TEST', 'urn:term'))?.children).toEqual([child]);
    });

  for (const bad of [
    null,
    {},
    { results: {} },
    { ...response('x'), sources: null },
    { ...response('x'), results: { class: { totalCount: 1, collection: [null] } } },
    { ...response('x'), results: { class: { totalCount: 1, collection: [{ ...term, termIri: 'bad iri' }] } } },
  ]) {
    it(`rejects malformed server envelope ${JSON.stringify(bad)}`, () => {
      expect(validSearchResponse(bad)).toBe(false);
      expect(validSearchResponse(response('valid'))).toBe(true);
    });
  }
  const wireTree = { sourceAcronym: 'TEST', termIri: 'urn:term', termLabel: 'term', totalCount: 0 };
  for (const bad of [
    null,
    {},
    { ...wireTree, sourceAcronym: 'OTHER' },
    { ...wireTree, termIri: 'urn:other' },
    { ...wireTree, path: [null] },
    { ...wireTree, children: [null] },
  ]) {
    it(`rejects malformed or misaddressed tree ${JSON.stringify(bad)}`, () => {
      expect(validHierarchy(bad, 'TEST', 'urn:term')).toBe(false);
      expect(validHierarchy(wireTree, 'TEST', 'urn:term')).toBe(true);
    });
  }
  for (const iri of ['', 'bare', '/relative', 'http://bad iri', 'urn:bad%ZZ', 'urn:bad<value>'])
    it(`refuses invalid identifier ${iri}`, () => {
      expect(validIri(iri)).toBe(false);
      expect(validIri('urn:échantillon:one')).toBe(true);
    });

  for (const depth of [1, 3, 8, 30])
    it(`bounds cyclic and repeated hierarchy paths at depth ${depth}`, () => {
      const nodes = new Map<string, Hierarchy>();
      for (let i = 0; i < depth; i++)
        nodes.set(`urn:${i}`, {
          ...tree,
          termIri: `urn:${i}`,
          children: [{ termIri: `urn:${(i + 1) % depth}`, termLabel: 'Child', hasChildren: true, descendantCount: 10 }],
        });
      const root = nodes.get('urn:0')!;
      expect(hierarchyRows(root, 'TEST', nodes, new Set(nodes.keys()), (iri) => iri)).toHaveLength(depth);
    });
});
