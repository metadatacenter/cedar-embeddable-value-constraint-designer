import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient } from './search/terminology-client';
import type { ControlledTermSet } from './search/constraint-set';
import type { BranchHit, ClassHit, OntologyHit, PropertyHit, SearchResponse } from './search/search-types';

/**
 * What an open result can become, and what Done, Escape and a failed search do about one.
 */
const DOID = { sourceSystem: 'bioportal', sourceAcronym: 'DOID' };
const melanoma: ClassHit = {
  type: 'class',
  ...DOID,
  termIri: 'http://doid/1909',
  termType: 'class',
  termLabel: 'melanoma',
  definition: 'A cell type cancer.',
  obsolete: false,
  hasChildren: true,
  descendantCount: 4,
};
const leaf: ClassHit = {
  ...melanoma,
  termIri: 'http://doid/1',
  termLabel: 'leaf',
  hasChildren: false,
  descendantCount: 0,
};
const branch: BranchHit = {
  type: 'branch',
  ...DOID,
  termBaseIri: 'http://doid/1909',
  termBaseLabel: 'melanoma',
  descendantCount: 4,
  obsolete: false,
};
const ontology: OntologyHit = { type: 'ontology', ...DOID };
const part: PropertyHit = {
  type: 'property',
  sourceSystem: 'bioportal',
  sourceAcronym: 'RO',
  sourceName: 'Relation Ontology',
  versionId: 'pin',
  termIri: 'urn:part',
  termLabel: 'part of',
  propertyKind: 'object',
  obsolete: false,
  hasChildren: false,
};
const answer: SearchResponse = {
  query: 'melanoma',
  sources: [{ ...DOID, sourceName: 'Human Disease Ontology', served: 'local', pinnable: true, versionCount: 3 }],
  results: { class: { totalCount: 1, countCapped: false, page: 1, pageSize: 25, collection: [melanoma] } },
};

describe('what an open result offers', () => {
  const client = { setBaseUrl: vi.fn(), search: vi.fn(), searchWithin: vi.fn(), hierarchy: vi.fn() };
  beforeEach(() => {
    vi.useFakeTimers();
    client.search.mockReset().mockResolvedValue(answer);
    client.hierarchy.mockReset().mockResolvedValue({ kind: 'absent', reason: 'The server holds no tree.' });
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
    const picker = fixture.componentInstance;
    const applied: ControlledTermSet[] = [];
    const events: string[] = [];
    picker.constraintsSelected.subscribe((set) => applied.push(set));
    picker.cancelled.subscribe(() => events.push('cancelled'));
    picker.discardRequested.subscribe(() => events.push('discardRequested'));
    return { fixture, picker, applied, events };
  }

  describe('the kinds of constraint a term can become', () => {
    it('puts the kind the open tab lists first', async () => {
      const { picker } = setup();
      await picker['run']('melanoma');
      expect(picker['offeredKinds'](melanoma)).toEqual(['class', 'branch']);
      picker['showTab']('branch');
      expect(picker['offeredKinds'](melanoma)).toEqual(['branch', 'class']);
      expect(picker['offeredKinds'](branch)).toEqual(['branch', 'class']);
    });

    it('offers a term with nothing under it as itself alone', () => {
      expect(setup().picker['offeredKinds'](leaf)).toEqual(['class']);
    });

    it('offers only what the host takes, and then names no kind', () => {
      const terms = setup({ termTypes: ['class'] }).picker;
      expect(terms['offeredKinds'](melanoma)).toEqual(['class']);
      expect(terms['offerLabel']('class')).toBe('common.select');
      const branches = setup({ termTypes: ['branch'] }).picker;
      expect(branches['offeredKinds'](leaf)).toEqual(['branch']);
      expect(branches['offerLabel']('branch')).toBe('common.select');
      const both = setup().picker;
      expect([both['offerLabel']('class'), both['offerLabel']('branch')]).toEqual([
        'detail.selectTerm',
        'detail.selectBranch',
      ]);
    });

    it('offers neither for a result that is not a term', () => {
      const { picker } = setup();
      expect(picker['offeredKinds'](ontology)).toEqual([]);
      expect(picker['offeredKinds'](part)).toEqual([]);
      expect(picker['asKind']('branch', ontology)).toBe(ontology);
    });

    it('turns a term into the branch under it, and a branch into its root', () => {
      const { picker } = setup();
      expect(picker['asKind']('branch', melanoma)).toMatchObject({
        type: 'branch',
        ...DOID,
        termBaseIri: melanoma.termIri,
        termBaseLabel: 'melanoma',
        descendantCount: 4,
      });
      expect(picker['asKind']('class', branch)).toMatchObject({
        type: 'class',
        ...DOID,
        termIri: branch.termBaseIri,
        termLabel: 'melanoma',
        hasChildren: true,
      });
      expect(picker['asKind']('class', melanoma)).toBe(melanoma);
    });
  });

  describe('Done with a result open', () => {
    async function opened(inputs: Record<string, unknown> = {}) {
      const made = setup(inputs);
      await made.picker['run']('melanoma');
      made.picker['mark'](melanoma);
      return made;
    }

    it('waits once, says which result, and finishes at the next press', async () => {
      const { picker, applied } = await opened();
      expect(picker['openNotice']()).toBeNull();
      picker['applyConstraints']();
      expect(applied).toEqual([]);
      expect(picker['openNotice']()).toMatchObject({ label: 'melanoma', after: expect.stringContaining('(DOID)') });
      picker['applyConstraints']();
      expect(applied).toHaveLength(1);
    });

    it.each(['class', 'branch'] as const)('finishes at once when the result was added as a %s', async (kind) => {
      const { picker, applied } = await opened();
      picker['choose'](picker['asKind'](kind, melanoma));
      picker['applyConstraints']();
      expect(applied).toHaveLength(1);
      expect(picker['openNotice']()).toBeNull();
    });

    it('does not ask again about a result the author added and took out', async () => {
      const { picker, applied } = await opened();
      picker['choose'](melanoma);
      picker['removeConstraint'](0);
      picker['applyConstraints']();
      expect(applied).toHaveLength(1);
    });

    it('asks about nothing the field already holds', async () => {
      const { applied, picker } = await opened({
        constraintSet: {
          constraints: [
            {
              sourceType: 'ontology-term',
              sourceId: melanoma.termIri,
              sourceName: 'melanoma',
              ontologyId: 'DOID',
              ...DOID,
            },
          ],
          actions: [],
        },
      });
      picker['applyConstraints']();
      expect(applied).toHaveLength(1);
    });

    it('asks about nothing in a full table, or once the result is closed', async () => {
      const full = await opened({
        maximumTerms: 1,
        constraintSet: {
          constraints: [{ sourceType: 'ontology', ontologyId: 'NCIT', ontologyName: 'NCIT', uri: 'urn:ncit' }],
          actions: [],
        },
      });
      full.picker['applyConstraints']();
      expect(full.applied).toHaveLength(1);
      const closed = await opened();
      closed.picker['mark'](melanoma);
      closed.picker['applyConstraints']();
      expect(closed.applied).toHaveLength(1);
    });

    it('asks again about the next result an author opens', async () => {
      const { picker, applied } = await opened();
      picker['applyConstraints']();
      picker['mark'](ontology);
      expect(picker['openNotice']()).toBeNull();
      picker['applyConstraints']();
      expect(applied).toEqual([]);
      expect(picker['openNotice']()?.label).toBe('Human Disease Ontology');
    });
  });

  describe('leaving with Escape', () => {
    const escape = () => new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });

    it('cancels where nothing would be lost, and otherwise asks the host', () => {
      const { picker, events } = setup();
      picker['onKeydown'](escape());
      expect(events).toEqual(['cancelled']);
      picker['choose'](melanoma);
      const pressed = escape();
      picker['onKeydown'](pressed);
      expect(events).toEqual(['cancelled', 'discardRequested']);
      expect(pressed.defaultPrevented).toBe(true);
    });
  });

  describe('asking again after a failure', () => {
    it('is offered for a search that failed, and not for one never made', async () => {
      const { picker, fixture } = setup();
      expect(picker['askable']()).toBe(false);
      client.search.mockRejectedValue(new Error('503'));
      await picker['run']('melanoma');
      expect(picker['askable']()).toBe(true);
      picker['onInput']({ target: { value: 'me' } } as unknown as Event);
      await vi.advanceTimersByTimeAsync(1000);
      expect(picker['askable']()).toBe(false);
      fixture.componentRef.setInput('terminologyBaseUrl', null);
      fixture.detectChanges();
      await picker['run']('melanoma');
      expect(picker['askable']()).toBe(false);
    });
  });

  describe('the words for what is chosen', () => {
    it('come from the host, or from a picker that offers properties alone', () => {
      expect(setup().picker['about']()).toBe('constraints');
      expect(setup({ termTypes: ['property'] }).picker['about']()).toBe('properties');
      expect(setup({ termTypes: ['class', 'property'] }).picker['about']()).toBe('constraints');
      expect(setup({ termTypes: ['class'], subject: 'types' }).picker['about']()).toBe('types');
      expect(setup({ subject: 'nonsense' }).picker['about']()).toBe('constraints');
    });

    it('caption the search box, except where one term is picked', () => {
      expect(setup().picker['searchCaption']()).toBe('bar.findConstraints');
      expect(setup({ subject: 'types' }).picker['searchCaption']()).toBe('subject.types.find');
      expect(setup({ selectionMode: 'term' }).picker['searchCaption']()).toBe('bar.findTerms');
    });

    it('name the ontology of a property by the name its search gave', () => {
      const { picker } = setup({ termTypes: ['property'] });
      expect(picker['sourceName'](part)).toBe('Relation Ontology');
      expect(picker['sourceName']({ ...part, sourceName: undefined } as unknown as PropertyHit)).toBe('RO');
    });
  });

  it('says a pinned release has been corrected, and nothing of one that has not', async () => {
    client.search.mockResolvedValue({
      ...answer,
      sources: [{ ...answer.sources[0]!, version: { id: 'old', declaredVersion: '2025-01', superseded: true } }],
    });
    const { picker } = setup();
    await picker['run']('melanoma');
    expect(picker['supersededRelease'](melanoma)).toBeNull();
    picker['setPins'](new Map([['DOID', { id: 'old', declaredVersion: '2025-01' }]]));
    expect(picker['supersededRelease'](melanoma)).toBe('2025-01');
    expect(picker['definitionOf'](melanoma)).toBe('A cell type cancer.');
    expect(picker['definitionOf'](branch)).toBeUndefined();
  });
});
