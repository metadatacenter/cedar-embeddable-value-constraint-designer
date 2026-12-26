import { describe, expect, it } from 'vitest';
import type { ControlledTermConfig } from './constraint-set';
import {
  answerRegistry,
  constraintAcronym,
  constraintIdentity,
  constraintLabel,
  constraintUri,
  definedByTheList,
  servedAcronym,
} from './constraint-presentation';

describe('what a constraint row reads', () => {
  it('labels each kind by its own name, then by its identifier, then by its kind', () => {
    const labels: [ControlledTermConfig, string][] = [
      [{ sourceType: 'ontology-branch', branchRootId: 'urn:root', branchRootName: 'disease' }, 'disease'],
      [{ sourceType: 'ontology-branch', branchRootId: 'urn:root', branchRootName: '' }, 'urn:root'],
      [{ sourceType: 'ontology-branch', branchRootId: '' }, 'ontology-branch'],
      [
        { sourceType: 'ontology', ontologyId: 'DOID', ontologyName: 'Human Disease Ontology' },
        'Human Disease Ontology',
      ],
      [{ sourceType: 'ontology', ontologyId: 'DOID' }, 'DOID'],
      [{ sourceType: 'ontology', ontologyId: '' }, 'ontology'],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t', label: 'melanoma', sourceName: 'Melanoma' }, 'melanoma'],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t', sourceName: 'Melanoma' }, 'Melanoma'],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t' }, 'urn:t'],
      [{ sourceType: 'ontology-term', sourceId: '' }, 'ontology-term'],
      [
        {
          sourceType: 'ontology-property',
          sourceId: 'urn:p',
          sourceName: 'part of',
          ontologyId: 'RO',
          propertyKind: 'object',
        },
        'part of',
      ],
      [{ sourceType: 'value-set', sourceId: 'urn:s', sourceName: 'Sex' }, 'Sex'],
      [{ sourceType: 'value-set', sourceId: 'urn:s' }, 'urn:s'],
      [{ sourceType: 'value-set', sourceId: '' }, 'value-set'],
    ];
    for (const [constraint, label] of labels) expect(constraintLabel(constraint)).toBe(label);
  });

  it('reads a row of a kind it does not recognize as empty text, not as undefined', () => {
    const unknown = { sourceType: 'something-else' } as unknown as ControlledTermConfig;
    expect([constraintLabel(unknown), constraintUri(unknown), constraintAcronym(unknown)]).toEqual(['', '', '']);
  });

  it('identifies an ontology by its stored uri, else its IRI, else its acronym, and every other kind by its own IRI', () => {
    expect(constraintUri({ sourceType: 'ontology', ontologyId: 'DOID', uri: 'urn:doid', iri: 'urn:doid:iri' })).toBe(
      'urn:doid',
    );
    expect(constraintUri({ sourceType: 'ontology', ontologyId: 'DOID', iri: 'urn:doid:iri' })).toBe('urn:doid:iri');
    expect(constraintUri({ sourceType: 'ontology', ontologyId: 'DOID' })).toBe('DOID');
    expect(constraintUri({ sourceType: 'ontology-branch', branchRootId: 'urn:root', sourceId: 'DOID' })).toBe(
      'urn:root',
    );
    expect(constraintUri({ sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'DOID' })).toBe('urn:t');
    expect(constraintUri({ sourceType: 'value-set', sourceId: 'urn:s', ontologyId: 'CEDARVS' })).toBe('urn:s');
  });

  it('names the ontology each kind belongs to by the field that kind records it in', () => {
    const acronyms: [ControlledTermConfig, string][] = [
      [{ sourceType: 'ontology', ontologyId: 'DOID' }, 'DOID'],
      [{ sourceType: 'ontology-branch', branchRootId: 'urn:r', sourceId: 'DOID', source: 'text' }, 'DOID'],
      [{ sourceType: 'ontology-branch', branchRootId: 'urn:r', source: 'MESH' }, 'MESH'],
      [{ sourceType: 'ontology-branch', branchRootId: 'urn:r' }, ''],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'NCIT', source: 'text' }, 'NCIT'],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t', source: 'HP' }, 'HP'],
      [{ sourceType: 'ontology-term', sourceId: 'urn:t' }, ''],
      [{ sourceType: 'value-set', sourceId: 'urn:s', ontologyId: 'CEDARVS' }, 'CEDARVS'],
      [{ sourceType: 'value-set', sourceId: 'urn:s' }, ''],
    ];
    for (const [constraint, acronym] of acronyms) expect(constraintAcronym(constraint)).toBe(acronym);
  });
});

describe('an answer its own list defines', () => {
  const answer: ControlledTermConfig = {
    sourceType: 'ontology-term',
    sourceId: 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive',
    ontologyId: 'LOCAL',
    source: 'LOCAL',
    termType: 'Value',
  };

  it('is told from a term of a vocabulary by the condition publication uses', () => {
    expect(definedByTheList(answer)).toBe(true);
    expect(definedByTheList({ ...answer, sourceSystem: 'BioPortal' })).toBe(true);
    expect(definedByTheList({ ...answer, sourceSystem: 'agroportal' })).toBe(false);
    expect(definedByTheList({ ...answer, iri: 'https://example.org/local.owl' })).toBe(false);
    expect(definedByTheList({ ...answer, version: { id: 'hash' } })).toBe(false);
    expect(definedByTheList({ ...answer, ontologyId: 'NCIT' })).toBe(false);
    expect(definedByTheList({ sourceType: 'ontology', ontologyId: 'LOCAL' })).toBe(false);
  });

  it('names caDSR only where the IRI states it', () => {
    expect(answerRegistry(answer.sourceId ?? '')).toBe('caDSR');
    expect(answerRegistry('https://example.org/values/other')).toBeNull();
  });
});

describe('when two constraints say the same thing', () => {
  const same = (a: ControlledTermConfig, b: ControlledTermConfig) => constraintIdentity(a) === constraintIdentity(b);
  const term: ControlledTermConfig = { sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'NCIT' };
  const branch: ControlledTermConfig = { sourceType: 'ontology-branch', branchRootId: 'urn:r', sourceId: 'DOID' };

  it('ignores labels and display text', () => {
    expect(same(term, { ...term, sourceName: 'Melanoma', label: 'melanoma', ontologyName: 'NCI Thesaurus' })).toBe(
      true,
    );
    expect(
      same({ sourceType: 'ontology', ontologyId: 'DOID' }, { sourceType: 'ontology', ontologyId: 'DOID', uri: 'x' }),
    ).toBe(true);
  });

  it('identifies an ontology by its system and acronym, whatever address or IRI it states', () => {
    const legacy: ControlledTermConfig = {
      sourceType: 'ontology',
      ontologyId: 'DOID',
      uri: 'https://data.bioontology.org/ontologies/DOID',
    };
    const authored: ControlledTermConfig = {
      sourceType: 'ontology',
      ontologyId: 'DOID',
      sourceSystem: 'bioportal',
      iri: 'http://purl.obolibrary.org/obo/doid.owl',
    };
    expect(same(legacy, authored)).toBe(true);
    expect(same(authored, { ...authored, sourceSystem: 'ols' })).toBe(false);
  });

  it('reads an absent system as BioPortal, and an absent depth or term type as their defaults', () => {
    expect(same(term, { ...term, sourceSystem: 'bioportal' })).toBe(true);
    expect(same(term, { ...term, termType: 'OntologyClass' })).toBe(true);
    expect(same(branch, { ...branch, searchDepth: 0 })).toBe(true);
  });

  it('tells apart two systems, releases, depths, term types, ontologies and terms', () => {
    expect(same(term, { ...term, sourceSystem: 'ols' })).toBe(false);
    expect(same(term, { ...term, version: { id: 'h' } })).toBe(false);
    expect(same({ ...term, version: { id: 'a' } }, { ...term, version: { id: 'b' } })).toBe(false);
    expect(same(term, { ...term, termType: 'Value' })).toBe(false);
    expect(same(term, { ...term, ontologyId: 'DOID' })).toBe(false);
    expect(same(term, { ...term, sourceId: 'urn:u' })).toBe(false);
    expect(same(branch, { ...branch, searchDepth: 2 })).toBe(false);
    expect(same(branch, { ...branch, branchRootId: 'urn:other' })).toBe(false);
    expect(same({ sourceType: 'ontology', ontologyId: 'DOID' }, { sourceType: 'ontology', ontologyId: 'HP' })).toBe(
      false,
    );
  });

  it('tells apart two kinds that share an identifier', () => {
    expect(
      same(
        { sourceType: 'value-set', sourceId: 'urn:x', ontologyId: 'A' },
        { sourceType: 'ontology-term', sourceId: 'urn:x', ontologyId: 'A' },
      ),
    ).toBe(false);
  });

  it('normalizes legacy URL and display-string acronyms for identity matching', () => {
    expect(servedAcronym('Human Disease Ontology (DOID)')).toBe('DOID');
    expect(servedAcronym('https://data.bioontology.org/ontologies/DOID')).toBe('DOID');
    expect(
      same(
        { sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'DOID' },
        { sourceType: 'ontology-term', sourceId: 'urn:t', source: 'Human Disease Ontology (DOID)' },
      ),
    ).toBe(true);
    expect(
      same(
        { sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'DOID' },
        { sourceType: 'ontology-term', sourceId: 'urn:t', ontologyId: 'https://data.bioontology.org/ontologies/DOID' },
      ),
    ).toBe(true);
  });
});
