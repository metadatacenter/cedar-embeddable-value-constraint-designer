import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient } from './search/terminology-client';
import type { ControlledTermSet } from './search/constraint-set';
import { isClassHit, type SearchResponse } from './search/search-types';
import { at } from '../testing/at';

const DOID = 'http://purl.obolibrary.org/obo/';

/** A field held to a DOID branch and one NCIT class, with a property constraint beside them. */
const field: ControlledTermSet = {
  constraints: [
    {
      sourceType: 'ontology-branch',
      branchRootId: `${DOID}DOID_4`,
      branchRootName: 'disease',
      sourceId: 'DOID',
      searchDepth: 0,
      version: { id: 'hash-2025', declaredVersion: '2025-12-23' },
    },
    { sourceType: 'ontology-term', sourceId: 'http://ncit/C2926', sourceName: 'Lung Carcinoma', ontologyId: 'NCIT' },
    {
      sourceType: 'ontology-property',
      sourceId: 'http://ro/part_of',
      sourceName: 'part of',
      ontologyId: 'RO',
      propertyKind: 'object',
    },
  ],
  actions: [],
};

const answer: SearchResponse = {
  query: 'asthma',
  sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
  results: {
    class: {
      totalCount: 1,
      countCapped: false,
      page: 1,
      pageSize: 25,
      collection: [
        {
          type: 'class',
          sourceSystem: 'bioportal',
          sourceAcronym: 'DOID',
          termIri: `${DOID}DOID_2841`,
          termType: 'class',
          termLabel: 'asthma',
          obsolete: false,
          hasChildren: false,
          descendantCount: 0,
        },
      ],
    },
  },
};

describe('choosing a term within a field', () => {
  const client = { setBaseUrl: vi.fn(), search: vi.fn(), searchWithin: vi.fn(), hierarchy: vi.fn() };

  beforeEach(() => {
    client.search.mockReset().mockResolvedValue({ ...answer, query: 'everywhere' });
    client.searchWithin.mockReset().mockResolvedValue(answer);
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  function setup(mode: 'term' | 'constraints', constraints: unknown = field) {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    fixture.componentRef.setInput('selectionMode', mode);
    fixture.componentRef.setInput('fieldConstraints', constraints);
    fixture.detectChanges();
    return { fixture, picker: fixture.componentInstance };
  }

  it('searches only within the constraints that hold terms', async () => {
    const { picker } = setup('term');
    await picker['run']('asthma');
    expect(client.search).not.toHaveBeenCalled();
    expect(client.searchWithin).toHaveBeenCalledOnce();
    const [query, scope] = at(client.searchWithin.mock.calls, 0);
    expect(query.query).toBe('asthma');
    expect((scope as ControlledTermSet).constraints.map((c) => c.sourceType)).toEqual([
      'ontology-branch',
      'ontology-term',
    ]);
    expect(picker['response']()).toEqual(answer);
  });

  it('names every constraint it searches within, not the ontologies they come from', () => {
    const { fixture } = setup('term');
    fixture.detectChanges();
    const strip = (fixture.nativeElement as HTMLElement).shadowRoot!.querySelector('.narrowing')!;
    const chips = [...strip.querySelectorAll('.chip.within')].map((chip) =>
      chip.textContent!.replace(/\s+/g, ' ').trim(),
    );
    expect(strip.textContent).toContain('Searching within');
    expect(chips).toHaveLength(2);
    expect(chips[0]).toContain('disease');
    expect(chips[0]).toContain('DOID');
    expect(chips[0]).toContain('DOID · 2025-12-23');
    expect(chips[1]).toContain('Lung Carcinoma');
    expect(chips[1]).toContain('NCIT');
  });

  it('states where a term the field itself defines comes from, on its chip, its row and its selection', async () => {
    const iri = 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive';
    const hit = {
      type: 'class' as const,
      sourceSystem: 'bioportal',
      sourceAcronym: 'LOCAL',
      termIri: iri,
      termType: 'value' as const,
      termLabel: 'ALIVE',
      obsolete: false,
      hasChildren: false,
      descendantCount: 0,
    };
    client.searchWithin.mockResolvedValue({
      ...answer,
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'LOCAL', served: 'local', pinnable: false }],
      results: { class: { totalCount: 1, countCapped: false, page: 1, pageSize: 25, collection: [hit] } },
    });
    const { fixture, picker } = setup('term', {
      constraints: [
        { sourceType: 'ontology-term', sourceId: iri, sourceName: 'ALIVE', ontologyId: 'LOCAL', termType: 'Value' },
      ],
      actions: [],
    });
    await picker['run']('alive');
    picker['setPick'](hit);
    fixture.detectChanges();
    const shadow = (fixture.nativeElement as HTMLElement).shadowRoot!;
    const read = (selector: string) => shadow.querySelector(selector)!.textContent!.replace(/\s+/g, ' ').trim();
    expect(read('.chip.within')).toContain('ALIVE · caDSR');
    expect(read('.about')).toBe('caDSR');
    expect(read('.selection-release')).toBe('');
    const [row] = picker['childGroupOf']([hit]).rows;
    expect(row).toMatchObject({ who: 'caDSR', sourceName: '', line: 'caDSR' });
    expect(picker['versionOf']('LOCAL')).toBe('');
    // The same acronym on a term the field's list does not define is that vocabulary's own.
    expect(picker['listSourceOf']({ ...hit, termIri: 'http://example.org/else' })).toBeNull();
  });

  it('shows a repeated constraint once and keeps two pins of one ontology apart', () => {
    const [branch] = field.constraints;
    const { picker } = setup('term', {
      constraints: [branch, branch, { ...branch, version: { id: 'hash-2026' } }],
      actions: [],
    });
    expect(picker['fieldScope']()?.constraints.map((c) => c.version?.id)).toEqual(['hash-2025', 'hash-2026']);
  });

  it('names the release a row was searched at from its constraints, and none where they disagree', () => {
    const { fixture, picker } = setup('term');
    expect(picker['versionOf']('DOID')).toBe('2025-12-23');
    expect(picker['versionOf']('NCIT')).toBe('latest');
    const [branch] = field.constraints;
    fixture.componentRef.setInput('fieldConstraints', {
      constraints: [branch, { ...branch, version: { id: 'hash-2026', declaredVersion: '2026-06-30' } }],
      actions: [],
    });
    expect(picker['versionOf']('DOID')).toBe('');
    // A constraint that names its ontology by address pins the release of the source it is served as.
    fixture.componentRef.setInput('fieldConstraints', {
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'https://data.bioontology.org/ontologies/NCIT',
          version: { id: 'hash-ncit', declaredVersion: '25.01' },
        },
      ],
      actions: [],
    });
    expect(picker['versionOf']('NCIT')).toBe('25.01');
  });

  it('opens a field carrying a stored move, and does not admit a term from the source it names', () => {
    const { picker } = setup('term', {
      ...field,
      actions: [
        {
          action: 'move',
          to: 0,
          termUri: 'http://loinc.org/LA1234',
          sourceUri: 'https://data.bioontology.org/ontologies/LOINC',
          source: 'https://data.bioontology.org/ontologies/LOINC',
          type: 'OntologyClass',
        },
      ],
    });
    const hit = at(answer.results.class!.collection.filter(isClassHit), 0);
    expect(picker['configurationError']()).toBeNull();
    expect(picker['unrecordable']({ ...hit, sourceAcronym: 'LOINC', termIri: 'http://loinc.org/LA1234' })).toEqual({
      key: 'errors.outsideFieldVocabulary',
    });
    expect(picker['unrecordable']({ ...hit, sourceAcronym: 'MESH' })).toEqual({ key: 'errors.outsideFieldVocabulary' });
  });

  it('admits the values of a value set whose collection a stored constraint names by its address', () => {
    const { picker } = setup('term', {
      constraints: [
        {
          sourceType: 'value-set',
          sourceId: 'https://cadsr.nci.nih.gov/metadata/CADSR-VS/a1b2',
          sourceName: 'Yes or no',
          ontologyId: 'http://data.bioontology.org/ontologies/CEDARVS',
          ontologyName: 'CEDARVS',
        },
      ],
      actions: [],
    });
    const hit = at(answer.results.class!.collection.filter(isClassHit), 0);
    expect(picker['unrecordable']({ ...hit, sourceAcronym: 'CEDARVS', termIri: 'http://cedarvs/yes' })).toBeNull();
  });

  it('reads the tree of a term at the release its constraint pins', () => {
    const { picker } = setup('term');
    expect(picker['hierarchyVersion']('DOID')).toBe('hash-2025');
    expect(picker['hierarchyVersion']('NCIT')).toBeUndefined();
  });

  describe('where the field pins one ontology at two releases', () => {
    const [branch] = field.constraints;
    const twice = { constraints: [branch, { ...branch, version: { id: 'hash-2026' } }], actions: [] };
    const asthma = `${DOID}DOID_2841`;
    const child = `${DOID}DOID_0060056`;
    const found = (termIri: string, termLabel: string) => ({
      kind: 'found',
      hierarchy: {
        sourceAcronym: 'DOID',
        termIri,
        termLabel,
        childCount: termIri === asthma ? 1 : 0,
        descendantCount: termIri === asthma ? 1 : 0,
        children:
          termIri === asthma
            ? [{ termIri: child, termLabel: 'allergic asthma', hasChildren: false, descendantCount: 0 }]
            : [],
      },
    });
    const absent = (version: string) => ({ kind: 'absent', reason: `Release ${version} of DOID does not contain it.` });
    /** The release each read of the term asked for. */
    const releasesRead = (iri: string) =>
      client.hierarchy.mock.calls.filter(([, read]) => read === iri).map(([, , version]) => version);

    async function marked(holds: (iri: string, version: string) => boolean) {
      client.hierarchy
        .mockReset()
        .mockImplementation(async (_acronym: string, iri: string, version: string) =>
          holds(iri, version) ? found(iri, iri === asthma ? 'asthma' : 'allergic asthma') : absent(version),
        );
      const { picker } = setup('term', twice);
      await picker['run']('asthma');
      const hit = at(answer.results.class!.collection.filter(isClassHit), 0);
      picker['mark'](hit);
      await picker['readHierarchy'](hit);
      return { picker, hit };
    }

    it('reads a term at the first release that holds it, and admits it there', async () => {
      const { picker, hit } = await marked((_iri, version) => version === 'hash-2026');
      expect(releasesRead(asthma)).toEqual(['hash-2025', 'hash-2026']);
      expect(picker['unrecordable'](hit)).toBeNull();
      expect(picker['hierarchyOf'](hit)?.termLabel).toBe('asthma');
      expect(picker['hierarchyVersion']('DOID')).toBe('hash-2026');
    });

    it('asks no other release once the first holds the term', async () => {
      const { picker, hit } = await marked(() => true);
      expect(releasesRead(asthma)).toEqual(['hash-2025']);
      expect(picker['unrecordable'](hit)).toBeNull();
    });

    it('refuses a term neither release holds, after asking each once', async () => {
      const { picker, hit } = await marked(() => false);
      expect(releasesRead(asthma)).toEqual(['hash-2025', 'hash-2026']);
      expect(picker['unrecordable'](hit)).toBe('Release hash-2025 of DOID does not contain it.');
    });

    it('checks a value set at each release in turn, as it does a term', async () => {
      const values = { sourceType: 'value-set', sourceId: 'urn:values', sourceName: 'Values', ontologyId: 'CEDARVS' };
      client.hierarchy
        .mockReset()
        .mockImplementation(async (_acronym: string, _iri: string, version: string) =>
          version === 'vs-2' ? found('urn:values', 'Values') : absent(version),
        );
      const { fixture, picker } = setup('term', {
        constraints: [
          { ...values, version: { id: 'vs-1' } },
          { ...values, version: { id: 'vs-2' } },
        ],
        actions: [],
      });
      fixture.componentRef.setInput('termTypes', ['class', 'valueSet']);
      const hit = {
        type: 'valueSet',
        sourceSystem: 'bioportal',
        sourceAcronym: 'CEDARVS',
        termBaseIri: 'urn:values',
      } as const;
      await picker['readValueSet'](hit);
      expect(releasesRead('urn:values')).toEqual(['vs-1', 'vs-2']);
      expect(picker['unrecordable'](hit)).toBeNull();
    });

    it('keeps a term picked from the tree at the release the tree was read at', async () => {
      const { picker, hit } = await marked((iri, version) => iri === child || version === 'hash-2026');
      const row = picker['treeRows'](hit).find((candidate) => candidate.iri === child)!;
      await picker['pickNode'](hit, row);
      expect(releasesRead(child)).toEqual(['hash-2026']);
      expect(picker['unrecordable'](picker['picked']())).toBeNull();
      expect(picker['hierarchyVersion']('DOID')).toBe('hash-2026');
    });
  });

  it('offers no release to step between when a host also passes sources for older pickers', () => {
    const { fixture } = setup('term');
    fixture.componentRef.setInput('sources', [
      { sourceAcronym: 'DOID', version: { id: 'hash-2025' } },
      { sourceAcronym: 'NCIT' },
    ]);
    fixture.detectChanges();
    const root = (fixture.nativeElement as HTMLElement).shadowRoot!;
    expect(root.querySelector('.scope-selector')).toBeNull();
    expect(root.querySelectorAll('.narrowing .chip.within')).toHaveLength(2);
  });

  it('leaves the constraints alone where the picker is not choosing one term', async () => {
    const { picker } = setup('constraints');
    await picker['run']('asthma');
    expect(client.searchWithin).not.toHaveBeenCalled();
    expect(client.search).toHaveBeenCalledOnce();
  });

  it('refuses a constraint set holding an entry that is not an object', async () => {
    for (const set of [
      { constraints: [null], actions: [] },
      { constraints: [], actions: [null] },
    ]) {
      const { picker } = setup('term', set);
      expect(picker['configurationError']()).toEqual({ key: 'errors.fieldConstraints' });
      await picker['run']('asthma');
    }
    expect(client.search).not.toHaveBeenCalled();
    expect(client.searchWithin).not.toHaveBeenCalled();
  });

  it('refuses constraints the search can take none of rather than searching everywhere', async () => {
    const { picker } = setup('term', {
      constraints: [
        { sourceType: 'ontology', ontologyName: 'An ontology with no acronym' },
        { sourceType: 'ontology-branch', sourceId: 'DOID' },
      ],
      actions: [],
    });
    expect(picker['configurationError']()).toEqual({ key: 'errors.fieldConstraints' });
    await picker['run']('asthma');
    expect(client.search).not.toHaveBeenCalled();
    expect(client.searchWithin).not.toHaveBeenCalled();
  });

  it('leaves a set with no constraints to the sources a host passes', async () => {
    const { fixture, picker } = setup('term', { constraints: [], actions: [] });
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'DOID' }]);
    fixture.detectChanges();
    expect(picker['configurationError']()).toBeNull();
    await picker['run']('asthma');
    expect(client.searchWithin).not.toHaveBeenCalled();
    expect(client.search).toHaveBeenCalledOnce();
    expect(at(client.search.mock.calls, 0)[0].sources).toEqual([{ sourceAcronym: 'DOID' }]);
  });

  it('refuses constraints that are not a constraint set rather than searching everywhere', async () => {
    const { picker } = setup('term', { constraints: 'DOID' });
    expect(picker['configurationError']()).toEqual({ key: 'errors.fieldConstraints' });
    await picker['run']('asthma');
    expect(client.search).not.toHaveBeenCalled();
    expect(client.searchWithin).not.toHaveBeenCalled();
  });

  it('refuses malformed fieldConstraints entries such as legacy latest versions, bad links, or non-string acronyms', async () => {
    for (const bad of [
      { constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', version: 'latest' }], actions: [] },
      {
        constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', links: { landingPage: 'javascript:alert(1)' } }],
        actions: [],
      },
      { constraints: [{ sourceType: 'ontology', ontologyId: 123 }], actions: [] },
      { constraints: [], actions: [{ action: 'move', termUri: 'urn:t', sourceUri: 'urn:s', source: 'DOID' }] },
    ]) {
      const { picker } = setup('term', bad);
      expect(picker['configurationError']()).toEqual({ key: 'errors.fieldConstraints' });
      await picker['run']('asthma');
    }
    expect(client.search).not.toHaveBeenCalled();
    expect(client.searchWithin).not.toHaveBeenCalled();
  });

  it('changes question identity when fieldConstraints changes branches within the same ontology', () => {
    const { fixture, picker } = setup('term', {
      constraints: [{ sourceType: 'ontology-branch', branchRootId: `${DOID}DOID_4`, sourceId: 'DOID', searchDepth: 0 }],
      actions: [],
    });
    const first = picker['question']();
    fixture.componentRef.setInput('fieldConstraints', {
      constraints: [
        { sourceType: 'ontology-branch', branchRootId: `${DOID}DOID_162`, sourceId: 'DOID', searchDepth: 0 },
      ],
      actions: [],
    });
    fixture.detectChanges();
    expect(picker['question']()).not.toBe(first);
  });

  describe('when a host assigns an equal copy of the constraints', () => {
    // A React effect or a Vue watcher assigns a new object on every render, though nothing changed.
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    function answered() {
      const { fixture, picker } = setup('term');
      fixture.componentRef.setInput('query', 'asthma');
      fixture.detectChanges();
      return { fixture, picker };
    }

    it('keeps the answer and the group open in it, and asks nothing again', async () => {
      const { fixture, picker } = answered();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.searchWithin).toHaveBeenCalledOnce();
      const group = at(picker['labelGroups'](), 0);
      picker['toggle'](group.key, group.hits);
      fixture.componentRef.setInput('fieldConstraints', structuredClone(field));
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.searchWithin).toHaveBeenCalledOnce();
      expect(picker['expanded']()).toBe(group.key);
      expect(picker['response']()).toEqual(answer);
    });

    it('keeps the search in the air rather than cancelling and sending it again', async () => {
      let deliver!: (response: SearchResponse) => void;
      client.searchWithin.mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)));
      const { fixture, picker } = answered();
      await vi.advanceTimersByTimeAsync(300);
      expect(client.searchWithin).toHaveBeenCalledOnce();
      const [, , signal] = at(client.searchWithin.mock.calls, 0) as [unknown, unknown, AbortSignal];
      fixture.componentRef.setInput('fieldConstraints', structuredClone(field));
      fixture.detectChanges();
      expect(signal.aborted).toBe(false);
      deliver(answer);
      await vi.advanceTimersByTimeAsync(1000);
      expect(client.searchWithin).toHaveBeenCalledOnce();
      expect(picker['response']()).toEqual(answer);
      expect(picker['searching']()).toBe(false);
    });
  });

  it('resolves pinOf to the release that actually holds a term when a field pins two releases', async () => {
    const [branch] = field.constraints;
    const hit = at(answer.results.class!.collection.filter(isClassHit), 0);
    client.hierarchy
      .mockResolvedValueOnce({ kind: 'absent', reason: { key: 'errors.termAbsent' } })
      .mockResolvedValueOnce({
        kind: 'found',
        hierarchy: { sourceAcronym: 'DOID', termIri: hit.termIri, termLabel: hit.termLabel, childCount: 0 },
      });
    const { picker } = setup('term', {
      constraints: [branch, { ...branch, version: { id: 'hash-2026', declaredVersion: '2026-06-30' } }],
      actions: [],
    });
    await picker['readHierarchy'](hit);
    expect(picker['pinOf'](hit)?.id).toBe('hash-2026');
  });

  it('forwards includeInactive on fieldConstraints to integrated search and updates question identity', async () => {
    const { fixture, picker } = setup('term', { ...field, includeInactive: true });
    const withInactive = picker['question']();
    await picker['run']('asthma');
    expect(client.searchWithin).toHaveBeenCalledOnce();
    expect(at(client.searchWithin.mock.calls, 0)[1]).toMatchObject({ includeInactive: true });

    fixture.componentRef.setInput('fieldConstraints', { ...field });
    fixture.detectChanges();
    expect(picker['question']()).not.toBe(withInactive);
    expect(picker['fieldScope']()).not.toHaveProperty('includeInactive');
  });
});
