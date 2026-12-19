import { describe, expect, it } from 'vitest';
import { PickedConstraint, toControlledTermConfig } from './picked-constraint';

describe('a picked branch', () => {
  it('reaches every level below its root until the author narrows it', () => {
    const config = toControlledTermConfig({
      type: 'branch',
      sourceAcronym: 'DOID',
      sourceSystem: 'bioportal',
      termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
      termBaseLabel: 'disease',
    });
    expect(config.sourceType === 'ontology-branch' ? config.searchDepth : undefined).toBe(0);
  });
});

describe('shared constraint links', () => {
  it.each(['epa', 'bioportal', 'future'])('preserves %s links and the exact version independently', (sourceSystem) => {
    const links = { landingPage: 'https://example.org/list', icon: 'https://example.org/icon.svg' };
    const hit = {
      type: 'valueSet' as const,
      sourceSystem,
      sourceAcronym: 'TEST',
      sourceIri: 'urn:source:test',
      termBaseIri: 'urn:set:one',
      termBaseLabel: 'Set one',
      version: { id: 'hash-v1' },
      links,
    };
    expect(toControlledTermConfig(hit).links).toEqual(links);
    expect(toControlledTermConfig(hit).version?.id).toBe('hash-v1');
  });
});

describe('the constraint each kind of pick becomes', () => {
  const base = { sourceAcronym: 'DOID', sourceSystem: 'bioportal', sourceIri: 'http://purl.obolibrary.org/obo/doid' };

  it('records a class as the term it names, in the ontology it came from', () => {
    expect(
      toControlledTermConfig({
        ...base,
        type: 'class',
        termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
        termLabel: 'melanoma',
        sourceName: 'Human Disease Ontology',
      }),
    ).toEqual({
      sourceType: 'ontology-term',
      termType: 'OntologyClass',
      sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
      sourceName: 'melanoma',
      ontologyId: 'DOID',
      ontologyName: 'Human Disease Ontology',
      sourceSystem: 'bioportal',
      links: undefined,
      iri: 'http://purl.obolibrary.org/obo/doid',
      version: undefined,
    });
  });

  it('records a value as a value, and any other term type as a class', () => {
    const term = { ...base, type: 'class' as const, termIri: 'urn:term', termLabel: 'term' };
    const typeOf = (termType?: string) => {
      const config = toControlledTermConfig(termType === undefined ? term : { ...term, termType });
      return config.sourceType === 'ontology-term' ? config.termType : undefined;
    };
    expect(typeOf('value')).toBe('Value');
    expect(typeOf('class')).toBe('OntologyClass');
    expect(typeOf(undefined)).toBe('OntologyClass');
  });

  it('records a branch by its root, and names the ontology by its acronym in sourceId', () => {
    expect(
      toControlledTermConfig({
        ...base,
        type: 'branch',
        termBaseIri: 'http://purl.obolibrary.org/obo/DOID_4',
        termBaseLabel: 'disease',
        sourceName: 'Human Disease Ontology',
      }),
    ).toEqual({
      sourceType: 'ontology-branch',
      sourceId: 'DOID',
      ontologyName: 'Human Disease Ontology',
      branchRootId: 'http://purl.obolibrary.org/obo/DOID_4',
      branchRootName: 'disease',
      searchDepth: 0,
      sourceSystem: 'bioportal',
      links: undefined,
      iri: 'http://purl.obolibrary.org/obo/doid',
      version: undefined,
    });
  });

  it('records an ontology by its system and acronym, with the IRI the source gave and no service address', () => {
    expect(toControlledTermConfig({ ...base, type: 'ontology', sourceName: 'Human Disease Ontology' })).toEqual({
      sourceType: 'ontology',
      sourceId: 'DOID',
      ontologyId: 'DOID',
      ontologyName: 'Human Disease Ontology',
      sourceSystem: 'bioportal',
      links: undefined,
      iri: 'http://purl.obolibrary.org/obo/doid',
      version: undefined,
    });
  });

  it('derives no service address for an ontology when the source gives no IRI', () => {
    const config = toControlledTermConfig({ type: 'ontology', sourceAcronym: 'NCIT', sourceSystem: 'bioportal' });
    expect(config).toEqual({
      sourceType: 'ontology',
      sourceId: 'NCIT',
      ontologyId: 'NCIT',
      ontologyName: 'NCIT',
      sourceSystem: 'bioportal',
    });
    expect(JSON.stringify(config)).not.toContain('data.bioontology.org');
  });

  it('records a value set by its IRI, in the collection it belongs to', () => {
    expect(
      toControlledTermConfig({
        ...base,
        type: 'valueSet',
        sourceAcronym: 'CEDARVS',
        termBaseIri: 'urn:vs:sex',
        termBaseLabel: 'Sex',
        sourceName: 'CEDAR value sets',
      }),
    ).toEqual({
      sourceType: 'value-set',
      sourceId: 'urn:vs:sex',
      sourceName: 'Sex',
      ontologyId: 'CEDARVS',
      ontologyName: 'CEDAR value sets',
      sourceSystem: 'bioportal',
      links: undefined,
      iri: 'http://purl.obolibrary.org/obo/doid',
      version: undefined,
    });
  });

  it('records how many terms an ontology or a value set holds, where the search said', () => {
    const ontology = toControlledTermConfig({ type: 'ontology', sourceAcronym: 'NCIT', termCount: 190000 });
    const set = toControlledTermConfig({ type: 'valueSet', sourceAcronym: 'VS', termBaseIri: 'urn:vs', termCount: 3 });
    expect([ontology, set].map((config) => ('numTerms' in config ? config.numTerms : 'absent'))).toEqual([190000, 3]);
    expect(toControlledTermConfig({ type: 'ontology', sourceAcronym: 'NCIT' })).not.toHaveProperty('numTerms');
  });

  it('leaves out what the pick has no value for, rather than recording it as undefined', () => {
    const config = toControlledTermConfig({ type: 'class', sourceAcronym: 'NCIT', termIri: 'urn:t', termLabel: 'T' });
    expect(Object.entries(config).filter(([, value]) => value === undefined)).toEqual([]);
    expect(Object.keys(config)).not.toContain('version');
  });

  it('keeps an acronym with reserved characters as it is, with no address built from it', () => {
    const config = toControlledTermConfig({ type: 'ontology', sourceAcronym: 'A/B?C' });
    expect(config).toMatchObject({ ontologyId: 'A/B?C', sourceId: 'A/B?C' });
    expect(config).not.toHaveProperty('uri');
  });

  it('records a property with its kind and the ontology it belongs to', () => {
    expect(
      toControlledTermConfig({
        ...base,
        sourceAcronym: 'RO',
        sourceIri: 'http://purl.obolibrary.org/obo/ro.owl',
        type: 'property',
        termIri: 'http://purl.obolibrary.org/obo/BFO_0000050',
        termLabel: 'part of',
        propertyKind: 'object',
        version: { id: 'ro-hash' },
      }),
    ).toEqual({
      sourceType: 'ontology-property',
      sourceId: 'http://purl.obolibrary.org/obo/BFO_0000050',
      sourceName: 'part of',
      ontologyId: 'RO',
      ontologyName: 'RO',
      propertyKind: 'object',
      sourceSystem: 'bioportal',
      links: undefined,
      iri: 'http://purl.obolibrary.org/obo/ro.owl',
      version: { id: 'ro-hash', effectiveDate: undefined, declaredVersion: undefined },
    });
  });

  const unnamed: readonly PickedConstraint[] = [
    { type: 'class', sourceAcronym: 'OCHV', sourceName: '', termIri: 'urn:term', termLabel: 'term' },
    { type: 'branch', sourceAcronym: 'OCHV', sourceName: '', termBaseIri: 'urn:root', termBaseLabel: 'root' },
    { type: 'ontology', sourceAcronym: 'OCHV', sourceName: '' },
    { type: 'valueSet', sourceAcronym: 'OCHV', sourceName: '', termBaseIri: 'urn:set' },
    {
      type: 'property',
      sourceAcronym: 'OCHV',
      sourceName: '',
      termIri: 'urn:property',
      termLabel: 'property',
      propertyKind: 'object',
    },
  ];
  it.each(unnamed)('names the ontology of a $type pick by its acronym when the source gives no name', (picked) => {
    expect(toControlledTermConfig(picked).ontologyName).toBe('OCHV');
  });

  it.each([undefined, '', '  '])('names a value set the store holds no label for (%j) by its IRI', (label) => {
    const picked: PickedConstraint = { type: 'valueSet', sourceAcronym: 'CEDARVS', termBaseIri: 'urn:set' };
    expect(toControlledTermConfig(label === undefined ? picked : { ...picked, termBaseLabel: label })).toMatchObject({
      sourceName: 'urn:set',
    });
    expect(toControlledTermConfig({ ...picked, termBaseLabel: 'Yes or no' })).toMatchObject({
      sourceName: 'Yes or no',
    });
  });

  it.each(['', '   '])('ignores a blank sourceIri (%j) and states neither an IRI nor an address', (sourceIri) => {
    const config = toControlledTermConfig({ type: 'ontology', sourceAcronym: 'DOID', sourceIri });
    expect(config).toMatchObject({ ontologyId: 'DOID' });
    expect(config).not.toHaveProperty('iri');
    expect(config).not.toHaveProperty('uri');
  });
});

describe('the release a pick records', () => {
  const pick = { type: 'ontology' as const, sourceAcronym: 'DOID' };

  it('records the content hash and both labels of a pinned release, and nothing else', () => {
    const config = toControlledTermConfig({
      ...pick,
      version: { id: 'e1dc041e', effectiveDate: '2023-11-23', declaredVersion: '0.1.3', superseded: true },
    });
    expect(config.version).toEqual({ id: 'e1dc041e', effectiveDate: '2023-11-23', declaredVersion: '0.1.3' });
  });

  it('records no release for a version without a content hash, which leaves the constraint at latest', () => {
    const config = toControlledTermConfig({
      ...pick,
      version: { effectiveDate: '2023-11-23', declaredVersion: '0.1.3' },
    });
    expect(config.version).toBeUndefined();
  });
});
