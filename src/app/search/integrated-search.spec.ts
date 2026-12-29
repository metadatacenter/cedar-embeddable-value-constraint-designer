import { describe, expect, it } from 'vitest';
import type { ControlledTermSet } from './constraint-set';
import { integratedSearchRequest, integratedSearchResponse, searchableConstraints } from './integrated-search';
import { at } from '../../testing/at';

const DOID = 'http://purl.obolibrary.org/obo/';

/** One of each kind a field can be constrained by, the way the designer holds them. */
const field: ControlledTermSet = {
  constraints: [
    {
      sourceType: 'ontology-branch',
      branchRootId: `${DOID}DOID_4`,
      branchRootName: 'disease',
      sourceId: 'DOID',
      source: 'Human Disease Ontology (DOID)',
      ontologyName: 'Human Disease Ontology',
      searchDepth: 0,
      version: { id: 'hash-2025', declaredVersion: '2025-12-23' },
    },
    {
      sourceType: 'ontology-term',
      sourceId: 'http://ncit/C2926',
      sourceName: 'Lung Carcinoma',
      ontologyId: 'NCIT',
    },
    { sourceType: 'ontology', ontologyId: 'HP', ontologyName: 'Human Phenotype Ontology', sourceSystem: 'bioportal' },
    { sourceType: 'value-set', sourceId: 'http://vs/sex', sourceName: 'Sex', ontologyId: 'CEDARVS', numTerms: 3 },
    {
      sourceType: 'ontology-property',
      sourceId: 'http://ro/part_of',
      sourceName: 'part of',
      ontologyId: 'RO',
      propertyKind: 'object',
    },
  ],
  actions: [
    {
      action: 'delete',
      termUri: `${DOID}DOID_2841`,
      sourceUri: `${DOID}DOID_4`,
      source: 'DOID',
      type: 'OntologyClass',
    },
  ],
};

describe('searching within a field', () => {
  it('sends each constraint as the server takes it, and leaves a property out', () => {
    const body = integratedSearchRequest('asthma', field, 20, 20);
    expect(body).toEqual({
      inputText: 'asthma',
      valueConstraints: {
        branches: [
          {
            uri: `${DOID}DOID_4`,
            acronym: 'DOID',
            source: 'Human Disease Ontology (DOID)',
            name: 'disease',
            maxDepth: 0,
            version: { id: 'hash-2025', declaredVersion: '2025-12-23' },
          },
        ],
        classes: [{ uri: 'http://ncit/C2926', prefLabel: 'Lung Carcinoma', type: 'OntologyClass', source: 'NCIT' }],
        ontologies: [{ acronym: 'HP', name: 'Human Phenotype Ontology', sourceSystem: 'bioportal' }],
        valueSets: [{ uri: 'http://vs/sex', vsCollection: 'CEDARVS', name: 'Sex', numTerms: 3 }],
        actions: [
          {
            action: 'delete',
            termUri: `${DOID}DOID_2841`,
            type: 'OntologyClass',
            source: 'DOID',
            sourceUri: `${DOID}DOID_4`,
          },
        ],
      },
      limit: 20,
      offset: 20,
    });
    expect(searchableConstraints(field)).toHaveLength(4);
  });

  it('leaves a branch depth to the server when the field records none', () => {
    const branch = at(field.constraints, 0);
    if (branch.sourceType !== 'ontology-branch') throw new Error('the fixture leads with its branch');
    const { searchDepth: _depth, ...withoutDepth } = branch;
    const body = integratedSearchRequest('x', { constraints: [withoutDepth], actions: [] }, 20, 0);
    expect(body.valueConstraints.branches[0]).not.toHaveProperty('maxDepth');
  });

  it("forwards a branch's operator and the set's includeInactive only where they are stated", () => {
    const plain = integratedSearchRequest('x', field, 25, 0);
    expect(plain.valueConstraints.branches[0]).not.toHaveProperty('operator');
    expect(plain.valueConstraints).not.toHaveProperty('includeInactive');

    const branch = at(field.constraints, 0);
    if (branch.sourceType !== 'ontology-branch') throw new Error('The fixture starts with a branch.');
    for (const operator of ['is-a', 'descendant-of', 'descendant-leaf'] as const) {
      const body = integratedSearchRequest('x', { ...field, constraints: [{ ...branch, operator }] }, 25, 0);
      expect(body.valueConstraints.branches[0]).toMatchObject({ operator });
    }
    const admitting = integratedSearchRequest('x', { ...field, includeInactive: true }, 25, 0);
    expect(admitting.valueConstraints).toMatchObject({ includeInactive: true });
    const excluding = integratedSearchRequest('x', { ...field, includeInactive: false }, 25, 0);
    expect(excluding.valueConstraints).not.toHaveProperty('includeInactive');
  });

  it('forwards per-source exclusions on ontologies and value sets when present', () => {
    const body = integratedSearchRequest(
      'a',
      {
        constraints: [
          { sourceType: 'ontology', ontologyId: 'DOID', exclusions: [`${DOID}DOID_4`] },
          {
            sourceType: 'value-set',
            sourceId: 'http://vs/sex',
            ontologyId: 'CEDARVS',
            exclusions: ['http://vs/other'],
          },
        ],
        actions: [],
      },
      10,
      0,
    );
    expect(body.valueConstraints.ontologies).toEqual([{ acronym: 'DOID', exclusions: [`${DOID}DOID_4`] }]);
    expect(body.valueConstraints.valueSets).toEqual([
      { uri: 'http://vs/sex', vsCollection: 'CEDARVS', exclusions: ['http://vs/other'] },
    ]);
  });

  it('reads the answer as terms, keeping each one the picker can use', () => {
    const answer = integratedSearchResponse(
      {
        totalCount: 3,
        collection: [
          {
            '@id': `${DOID}DOID_0080810`,
            id: 'DOID_0080810',
            type: 'OntologyClass',
            prefLabel: 'acute asthma',
            definition: 'An asthma with sudden onset.',
            source: 'https://data.bioontology.org/ontologies/DOID',
          },
          {
            '@id': 'http://vs/female',
            type: 'Value',
            prefLabel: 'Female',
            source: 'https://data.bioontology.org/ontologies/CEDARVS',
          },
          // An IRI with a space is that term's defect, not the page's.
          {
            '@id': 'http://example.org/Respiratory System',
            type: 'OntologyClass',
            prefLabel: 'Respiratory',
            source: 'X',
          },
        ],
      },
      'a',
      field,
      20,
      0,
    );
    expect(answer?.results.class?.totalCount).toBe(3);
    expect(answer?.results.class?.collection).toEqual([
      {
        type: 'class',
        sourceSystem: 'bioportal',
        sourceAcronym: 'DOID',
        termIri: `${DOID}DOID_0080810`,
        termType: 'class',
        termLabel: 'acute asthma',
        obsolete: false,
        hasChildren: false,
        descendantCount: 0,
        definition: 'An asthma with sudden onset.',
      },
      {
        type: 'class',
        sourceSystem: 'bioportal',
        sourceAcronym: 'CEDARVS',
        termIri: 'http://vs/female',
        termType: 'value',
        termLabel: 'Female',
        obsolete: false,
        hasChildren: false,
        descendantCount: 0,
      },
    ]);
    expect(answer?.sources.map((source) => [source.sourceAcronym, source.sourceName])).toEqual([
      ['DOID', 'Human Disease Ontology'],
      ['CEDARVS', undefined],
    ]);
  });

  it('reads the page from the window the server answered', () => {
    const answer = integratedSearchResponse(
      { totalCount: 45, request: { limit: 20, offset: 40 }, currentOffset: 40, collection: [] },
      'a',
      field,
      20,
      0,
    );
    expect(answer?.results.class).toMatchObject({ totalCount: 45, page: 3, pageSize: 20 });
  });

  it('is not an answer without a count and a collection', () => {
    expect(integratedSearchResponse({ collection: [] }, 'a', field, 20, 0)).toBeNull();
    expect(integratedSearchResponse({ totalCount: 0 }, 'a', field, 20, 0)).toBeNull();
    expect(integratedSearchResponse(null, 'a', field, 20, 0)).toBeNull();
  });
});

describe('stating a constraint as the integrated search takes it', () => {
  const request = (constraints: ControlledTermSet['constraints'], actions: ControlledTermSet['actions'] = []) =>
    integratedSearchRequest('q', { constraints, actions }, 20, 0).valueConstraints;

  it('carries the identity, system and release every kind shares, and leaves out what is empty', () => {
    const links = { landingPage: 'https://example.org/hp' };
    expect(
      request([
        {
          sourceType: 'ontology',
          ontologyId: 'HP',
          uri: 'https://data.bioontology.org/ontologies/HP',
          numTerms: 0,
          links,
          iri: 'http://purl.obolibrary.org/obo/hp',
          sourceSystem: 'bioportal',
          version: { id: 'hp-hash', effectiveDate: '2026-01-01' },
        },
        {
          sourceType: 'ontology',
          ontologyId: 'MESH',
          ontologyName: '',
          uri: '',
          iri: '',
          sourceSystem: '',
          numTerms: null,
        },
      ]).ontologies,
    ).toEqual([
      {
        acronym: 'HP',
        uri: 'https://data.bioontology.org/ontologies/HP',
        numTerms: 0,
        links,
        iri: 'http://purl.obolibrary.org/obo/hp',
        sourceSystem: 'bioportal',
        version: { id: 'hp-hash', effectiveDate: '2026-01-01' },
      },
      { acronym: 'MESH' },
    ]);
  });

  it('sends a release by its content hash, with only the labels it has', () => {
    const [entry] = request([
      { sourceType: 'ontology', ontologyId: 'HP', version: { id: 'h', effectiveDate: '', declaredVersion: '1.0' } },
    ]).ontologies;
    expect(entry).toEqual({ acronym: 'HP', version: { id: 'h', declaredVersion: '1.0' } });
  });

  it('leaves out a constraint the server could not search within', () => {
    const empty = request([
      { sourceType: 'ontology', ontologyId: '' },
      { sourceType: 'ontology-branch', branchRootId: '', sourceId: 'DOID' },
      { sourceType: 'ontology-branch', branchRootId: 'urn:root' },
      { sourceType: 'ontology-term', sourceId: 'urn:term' },
      { sourceType: 'ontology-term', sourceId: '', ontologyId: 'NCIT' },
      { sourceType: 'value-set', sourceId: 'urn:set' },
      { sourceType: 'value-set', sourceId: '', ontologyId: 'CEDARVS' },
    ]);
    expect(empty).toEqual({ ontologies: [], branches: [], classes: [], valueSets: [], actions: [] });
    expect(
      searchableConstraints({
        constraints: [
          { sourceType: 'ontology', ontologyId: '' },
          { sourceType: 'ontology', ontologyId: 'HP' },
        ],
        actions: [],
      }),
    ).toEqual([{ sourceType: 'ontology', ontologyId: 'HP' }]);
    expect(searchableConstraints(undefined)).toEqual([]);
  });

  it("names a branch's source by its acronym where the field records no source text", () => {
    const [branch] = request([{ sourceType: 'ontology-branch', branchRootId: 'urn:root', source: 'DOID' }]).branches;
    expect(branch).toEqual({ uri: 'urn:root', acronym: 'DOID', source: 'DOID' });
    const [named] = request([{ sourceType: 'ontology-branch', branchRootId: 'urn:root', sourceId: 'DOID' }]).branches;
    expect(named).toEqual({ uri: 'urn:root', acronym: 'DOID', source: 'DOID' });
  });

  it("labels a class by its source's name, then its label, then its IRI", () => {
    const classes = request([
      { sourceType: 'ontology-term', sourceId: 'urn:a', sourceName: 'Name', label: 'Label', ontologyId: 'X' },
      { sourceType: 'ontology-term', sourceId: 'urn:b', label: 'Label', source: 'Y', termType: 'Value' },
      { sourceType: 'ontology-term', sourceId: 'urn:c', ontologyId: 'X' },
    ]).classes;
    expect(classes).toEqual([
      { uri: 'urn:a', prefLabel: 'Name', type: 'OntologyClass', label: 'Label', source: 'X' },
      { uri: 'urn:b', prefLabel: 'Label', type: 'Value', label: 'Label', source: 'Y' },
      { uri: 'urn:c', prefLabel: 'urn:c', type: 'OntologyClass', source: 'X' },
    ]);
  });

  it('sends a value set without a name or count it does not have', () => {
    expect(
      request([{ sourceType: 'value-set', sourceId: 'urn:set', ontologyId: 'CEDARVS', numTerms: null }]).valueSets,
    ).toEqual([{ uri: 'urn:set', vsCollection: 'CEDARVS' }]);
  });

  it('sends no stored move, and an action without a source IRI without one', () => {
    expect(
      request(
        [],
        [
          { action: 'move', termUri: 'urn:t', sourceUri: 'urn:s', source: 'DOID', type: 'Value', to: 0 },
          { action: 'delete', termUri: 'urn:t', sourceUri: '', source: 'DOID', type: 'OntologyClass' },
        ],
      ).actions,
    ).toEqual([{ action: 'delete', termUri: 'urn:t', type: 'OntologyClass', source: 'DOID' }]);
  });

  it('prefers ontologyId over a legacy display string in source for class constraints', () => {
    const request = integratedSearchRequest(
      'melanoma',
      {
        constraints: [
          {
            sourceType: 'ontology-term',
            sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
            sourceName: 'melanoma',
            ontologyId: 'DOID',
            source: 'Human Disease Ontology (DOID)',
          },
        ],
        actions: [],
      },
      25,
      0,
    );
    expect(request.valueConstraints.classes).toEqual([
      {
        uri: 'http://purl.obolibrary.org/obo/DOID_1909',
        prefLabel: 'melanoma',
        type: 'OntologyClass',
        source: 'DOID',
      },
    ]);
  });
});

describe('reading the integrated search answer', () => {
  const term = (fields: Record<string, unknown>) => ({
    '@id': 'http://example.org/t',
    prefLabel: 'term',
    source: 'https://data.bioontology.org/ontologies/DOID',
    ...fields,
  });
  const read = (body: Record<string, unknown>, set: ControlledTermSet = field) =>
    integratedSearchResponse({ totalCount: 1, collection: [], ...body }, 'q', set, 20, 40);

  it('leaves out a term with no label or no source, and keeps the rest', () => {
    const answer = read({
      collection: [
        term({ prefLabel: '' }),
        term({ source: '' }),
        term({ source: '/' }),
        term({ prefLabel: 7 }),
        'not a term',
        term({ '@id': 'http://example.org/kept', definition: '' }),
      ],
    });
    expect(answer?.results.class?.collection.map((hit) => [hit.sourceAcronym, hit.type])).toEqual([['DOID', 'class']]);
    expect(answer?.results.class?.collection[0]).not.toHaveProperty('definition');
    // The page is counted as the server sent it, so the terms left out do not end the list.
    expect(answer?.results.class?.receivedCount).toBe(6);
  });

  it('names a term from a source no constraint names as BioPortal, with no name for its source', () => {
    const answer = read({ collection: [term({ source: 'https://data.bioontology.org/ontologies/MONDO' })] });
    expect(answer?.results.class?.collection[0]).toMatchObject({ sourceAcronym: 'MONDO', sourceSystem: 'bioportal' });
    expect(answer?.sources).toEqual([
      { sourceSystem: 'bioportal', sourceAcronym: 'MONDO', served: 'local', pinnable: false },
    ]);
  });

  it('leaves out a term whose source is not an address', () => {
    expect(read({ collection: [term({ source: 7 }), term({ source: null })] })?.results.class?.collection).toEqual([]);
  });

  it('takes the acronym from the end of the source address, whatever its trailing slash', () => {
    const answer = read({ collection: [term({ source: 'https://data.bioontology.org/ontologies/HP/' })] });
    expect(answer?.results.class?.collection[0]?.sourceAcronym).toBe('HP');
  });

  it("names a term's system after the constraint it was found within", () => {
    const set: ControlledTermSet = {
      constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', sourceSystem: 'ols', ontologyName: 'Disease' }],
      actions: [],
    };
    const answer = read({ collection: [term({}), term({ '@id': 'http://example.org/u' })] }, set);
    expect(answer?.results.class?.collection.map((hit) => hit.sourceSystem)).toEqual(['ols', 'ols']);
    expect(answer?.sources).toEqual([
      { sourceSystem: 'ols', sourceAcronym: 'DOID', sourceName: 'Disease', served: 'local', pinnable: false },
    ]);
  });

  it('says the count is a floor where the server says it read only part of a source', () => {
    expect(read({ totalCount: 1000, countCapped: true })?.results.class).toMatchObject({
      totalCount: 1000,
      countCapped: true,
    });
    for (const countCapped of [false, null, 'true', 1])
      expect(read({ countCapped })?.results.class?.countCapped).toBe(false);
  });

  it('falls back to the window it asked for when the server states none', () => {
    expect(read({})?.results.class).toMatchObject({ page: 3, pageSize: 20, countCapped: false });
    expect(read({ request: { limit: 0 }, currentOffset: -1 })?.results.class).toMatchObject({
      page: 3,
      pageSize: 20,
    });
    expect(read({ request: { limit: 10 }, currentOffset: 0 })?.results.class).toMatchObject({ page: 1, pageSize: 10 });
    expect(read({ request: { limit: 7 }, currentOffset: 13 })?.results.class).toMatchObject({ page: 2, pageSize: 7 });
  });

  it('is not an answer with a count no server states', () => {
    for (const totalCount of [-1, 1.5, '3', Number.MAX_SAFE_INTEGER + 1])
      expect(integratedSearchResponse({ totalCount, collection: [] }, 'q', field, 20, 0)).toBeNull();
    expect(integratedSearchResponse({ totalCount: 0, collection: {} }, 'q', field, 20, 0)).toBeNull();
    expect(integratedSearchResponse([], 'q', field, 20, 0)).toBeNull();
    expect(integratedSearchResponse({ totalCount: 0, collection: [] }, 'q', field, 20, 0)?.query).toBe('q');
  });
});

it('preserves a positive current-only response to a legacy field query', () => {
  const answer = integratedSearchResponse(
    {
      totalCount: 1,
      collection: [
        {
          '@id': 'https://example.org/place',
          prefLabel: 'Place',
          source: 'GAZ',
          sourceSystem: 'bioportal-current',
          mode: 'unversioned',
        },
      ],
    },
    'place',
    { constraints: [{ sourceType: 'ontology', ontologyId: 'GAZ' }], actions: [] },
    20,
    0,
  );
  expect(answer?.results.class?.collection[0]?.sourceSystem).toBe('bioportal-current');
  expect(answer?.sources[0]?.pinnable).toBe(false);
});

describe('two sources that share an acronym', () => {
  const GAZ = 'http://purl.obolibrary.org/obo/GAZ_';
  const pinned: ControlledTermSet['constraints'][number] = {
    sourceType: 'ontology',
    ontologyId: 'GAZ',
    ontologyName: 'Gazetteer, pinned',
    sourceSystem: 'bioportal',
    version: { id: 'gaz-hash' },
  };
  const current: ControlledTermSet['constraints'][number] = {
    sourceType: 'ontology',
    ontologyId: 'GAZ',
    ontologyName: 'Gazetteer, current',
    sourceSystem: 'bioportal-current',
  };
  /** A hit with the members the server's `SearchResult` writes for every source. */
  const wire = (id: string, fields: Record<string, unknown> = {}) => ({
    id: `GAZ_${id}`,
    '@id': `${GAZ}${id}`,
    '@type': 'http://www.w3.org/2002/07/owl#Class',
    type: 'OntologyClass',
    prefLabel: `Place ${id}`,
    notation: null,
    definition: null,
    source: 'GAZ',
    matchType: null,
    matchedSynonyms: [],
    ...fields,
  });
  const pinnedHit = wire('1', { sourceSystem: 'bioportal', version: { id: 'gaz-hash' } });
  const currentHit = wire('2', {
    sourceSystem: 'bioportal-current',
    mode: 'unversioned',
    warning:
      'Unversioned. Available terms may change after publication. ' +
      'Branches follow subclasses only. Geographic containment is excluded.',
  });
  const read = (constraints: ControlledTermSet['constraints'], collection: object[]) => {
    const answer = integratedSearchResponse(
      { totalCount: collection.length, collection },
      'place',
      { constraints, actions: [] },
      20,
      0,
    );
    return {
      systems: answer?.results.class?.collection.map((hit) => hit.sourceSystem),
      sources: answer?.sources.map((source) => [source.sourceSystem, source.sourceName]),
    };
  };

  for (const [order, constraints] of [
    ['the pinned source first', [pinned, current]],
    ['the current source first', [current, pinned]],
  ] as const) {
    it(`keeps each term and name with its own system, with ${order}`, () => {
      expect(read([...constraints], [pinnedHit, currentHit])).toEqual({
        systems: ['bioportal', 'bioportal-current'],
        sources: [
          ['bioportal', 'Gazetteer, pinned'],
          ['bioportal-current', 'Gazetteer, current'],
        ],
      });
    });

    it(`sends the release with the pinned source alone, with ${order}`, () => {
      const body = integratedSearchRequest('place', { constraints: [...constraints], actions: [] }, 20, 0);
      const { ontologies } = body.valueConstraints;
      expect(ontologies).toHaveLength(2);
      expect(ontologies).toContainEqual({
        acronym: 'GAZ',
        name: 'Gazetteer, pinned',
        sourceSystem: 'bioportal',
        version: { id: 'gaz-hash' },
      });
      expect(ontologies).toContainEqual({
        acronym: 'GAZ',
        name: 'Gazetteer, current',
        sourceSystem: 'bioportal-current',
      });
    });

    it(`omits a hit with ambiguous provenance when no system is stated, with ${order}`, () => {
      for (const fields of [{}, { sourceSystem: null }, { sourceSystem: ' ' }])
        expect(read([...constraints], [wire('3', fields)])).toEqual({ systems: [], sources: [] });
    });
  }

  it('reads an enumerated class, whose source is an address, by its stated system', () => {
    const source = 'https://data.bioontology.org/ontologies/GAZ';
    expect(read([current, pinned], [{ ...pinnedHit, source }])).toEqual({
      systems: ['bioportal'],
      sources: [['bioportal', 'Gazetteer, pinned']],
    });
  });

  it('keeps a stated system no constraint names, without borrowing a name for it', () => {
    expect(read([pinned, current], [wire('4', { sourceSystem: 'agroportal' })])).toEqual({
      systems: ['agroportal'],
      sources: [['agroportal', undefined]],
    });
  });

  it('names the current source after a floating BioPortal constraint, never a pinned one', () => {
    const floating = { sourceType: 'ontology', ontologyId: 'GAZ', ontologyName: 'Gazetteer' } as const;
    expect(read([pinned, floating], [currentHit]).sources).toEqual([['bioportal-current', 'Gazetteer']]);
    expect(read([pinned], [currentHit]).sources).toEqual([['bioportal-current', undefined]]);
  });

  it('keeps the current distribution warning separate from the pinned source', () => {
    const result = integratedSearchResponse(
      { totalCount: 2, collection: [pinnedHit, currentHit] },
      'place',
      { constraints: [pinned, current], actions: [] },
      20,
      0,
    );
    expect(result?.sources[0]?.warning).toBeUndefined();
    expect(result?.sources[0]?.mode).toBeUndefined();
    expect(result?.sources[1]?.warning).toMatch(/Geographic containment/);
    expect(result?.sources[1]?.mode).toBe('unversioned');
  });

  it('matches a constraint to a stated system without regard to case', () => {
    expect(read([current, { ...pinned, sourceSystem: 'BioPortal' }], [pinnedHit]).sources).toEqual([
      ['bioportal', 'Gazetteer, pinned'],
    ]);
  });
});

describe('searching within a field bound to a composed value constraint', () => {
  const composedSet: ControlledTermSet = {
    constraints: [],
    actions: [],
    includeInactive: true,
    composed: {
      values: [
        {
          type: 'branch',
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          sourceName: 'NCI Thesaurus',
          termBaseIri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14234',
          termBaseLabel: 'Mammalia',
          termMaxDepth: 0,
          version: { id: 'ncit-hash', declaredVersion: '26.07d' },
        },
        {
          type: 'reference',
          id: 'https://repo.metadatacenter.org/value-constraints/11111111-1111-4111-8111-111111111111',
          version: '1.0.0',
          resolved: {
            values: [
              {
                type: 'intersection',
                of: [
                  {
                    type: 'branch',
                    sourceSystem: 'bioportal',
                    sourceAcronym: 'DOID',
                    sourceName: 'Human Disease Ontology',
                    termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
                    termBaseLabel: 'disease',
                  },
                ],
              },
            ],
          },
        },
      ],
      exclude: [
        {
          type: 'class',
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          termIri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14225',
          termLabel: 'Human',
          termType: 'class',
        },
      ],
    },
  };

  it('extracts searchable atomic constraints from composed rules and forwards values and exclude verbatim', () => {
    const searchable = searchableConstraints(composedSet);
    expect(searchable).toHaveLength(2);
    expect(searchable.map((c) => c.sourceType)).toEqual(['ontology-branch', 'ontology-branch']);

    const request = integratedSearchRequest('mouse', composedSet, 25, 0);
    expect(request).toEqual({
      inputText: 'mouse',
      limit: 25,
      offset: 0,
      valueConstraints: {
        ontologies: [],
        branches: [],
        classes: [],
        valueSets: [],
        actions: [],
        includeInactive: true,
        values: composedSet.composed!.values,
        exclude: composedSet.composed!.exclude,
      },
    });
  });

  it('resolves source names and systems for composed search hits', () => {
    const answer = integratedSearchResponse(
      {
        totalCount: 1,
        collection: [
          {
            '@id': 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C14238',
            prefLabel: 'Mouse',
            source: 'https://data.bioontology.org/ontologies/NCIT',
          },
        ],
      },
      'mouse',
      composedSet,
      25,
      0,
    );
    expect(answer?.sources).toEqual([
      {
        sourceSystem: 'bioportal',
        sourceAcronym: 'NCIT',
        sourceName: 'NCI Thesaurus',
        served: 'local',
        pinnable: false,
      },
    ]);
  });
});
