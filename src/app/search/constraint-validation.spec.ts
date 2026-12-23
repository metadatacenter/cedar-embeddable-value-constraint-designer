import { describe, expect, it } from 'vitest';
import { BRANCH_OPERATORS } from './constraint-set';
import { displayConstraints, validateConstraints, validIri } from './constraint-validation';
import { at } from '../../testing/at';

describe('shared model validation at the picker boundary', () => {
  it.each([
    null,
    {},
    { icon: 'bioportal' },
    { landingPage: 'javascript:alert(1)' },
    { landingPage: 'https://example.org', provider: 'epa' },
  ])('refuses invalid links %j as a fault of their row', (links) => {
    expect(
      validateConstraints({ constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', links }], actions: [] }),
    ).toEqual([{ path: 'constraints/0', row: 1, code: 'links' }]);
  });
  it('accepts generic URLs without changing the source or version', () => {
    const constraint = {
      sourceType: 'ontology',
      ontologyId: 'DOID',
      version: { id: 'snapshot' },
      links: { landingPage: 'https://example.org/source', icon: 'https://example.org/icon.svg' },
    };
    const before = JSON.stringify(constraint);
    expect(validateConstraints({ constraints: [constraint], actions: [] })).toEqual([]);
    expect(JSON.stringify(constraint)).toBe(before);
  });
  it.each(['\u001c', '\u001d', '\u001e', '\u001f', ' '])('refuses a blank version id %j', (id) => {
    expect(
      validateConstraints({
        constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', version: { id } }],
        actions: [],
      }),
    ).toEqual([expect.objectContaining({ code: 'version' })]);
  });
  it.each(['\u00a0', '\u2007', '\u202f', '\ufeff'])('preserves a nonblank version id %j', (id) => {
    const draft = { constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', version: { id } }], actions: [] };
    expect(validateConstraints(draft)).toEqual([]);
    expect(at(draft.constraints, 0).version.id).toBe(id);
  });
  it.each(['urn:x\u0085', 'urn:x\ud800', 'urn:x\ufffe', 'urn:x\ue000', 'urn:x#a#b', 'urn:', 'http://'])(
    'refuses malformed identifiers %j',
    (value) => expect(validIri(value)).toBe(false),
  );
  it.each(['urn:café', 'urn:x\ufeff', 'urn:x?q=\ue000'])('accepts valid identifier spelling %j', (value) =>
    expect(validIri(value)).toBe(true),
  );
});

describe('validating a constraint draft', () => {
  const ontology = { sourceType: 'ontology', ontologyId: 'DOID' };
  const branch = { sourceType: 'ontology-branch', branchRootId: 'urn:root', sourceId: 'DOID' };
  const term = { sourceType: 'ontology-term', sourceId: 'urn:term', ontologyId: 'DOID' };
  const valueSet = { sourceType: 'value-set', sourceId: 'urn:set', ontologyId: 'CEDARVS' };
  const property = {
    sourceType: 'ontology-property',
    sourceId: 'urn:part',
    sourceName: 'part of',
    ontologyId: 'RO',
    propertyKind: 'annotation',
  };
  const codes = (constraints: unknown[], actions: unknown[] = []) =>
    validateConstraints({ constraints, actions }).map((issue) => issue.code);

  it('accepts one well-formed constraint of each kind', () => {
    expect(codes([ontology, branch, term, valueSet, property])).toEqual([]);
  });

  it('refuses a draft that is not a set of constraints and actions', () => {
    for (const value of [null, [], 'set', { constraints: [] }, { actions: [] }, { constraints: {}, actions: [] }])
      expect(validateConstraints(value)).toEqual([{ path: '', code: 'shape' }]);
  });

  it('names the row of each issue, counting from one', () => {
    expect(validateConstraints({ constraints: [ontology, { sourceType: 'class' }], actions: [] })).toEqual([
      { path: 'constraints/1', row: 2, code: 'kind' },
    ]);
  });

  it('refuses more constraints than the maximum, and no fewer', () => {
    expect(validateConstraints({ constraints: [ontology, term], actions: [] }, 2)).toEqual([]);
    expect(validateConstraints({ constraints: [ontology, term], actions: [] }, 1)).toEqual([
      { path: 'constraints', code: 'maximum' },
    ]);
  });

  it('refuses a kind the picker was not asked to offer', () => {
    const draft = { constraints: [ontology, branch, term, valueSet, property], actions: [] };
    expect(validateConstraints(draft, undefined, ['class', 'branch']).map((issue) => issue.row)).toEqual([1, 4, 5]);
    expect(validateConstraints(draft, undefined, ['class']).map((issue) => issue.code)).toEqual([
      'disabled',
      'disabled',
      'disabled',
      'disabled',
    ]);
    expect(validateConstraints(draft, undefined, ['ontology', 'valueSet', 'property']).map((i) => i.row)).toEqual([
      2, 3,
    ]);
  });

  it('refuses a constraint without the identifier its kind is', () => {
    expect(codes([{ ...ontology, ontologyId: ' ' }])).toEqual(['identifier']);
    expect(codes([{ ...ontology, ontologyId: 'DOID', sourceId: 'not read' }])).toEqual([]);
    expect(codes([{ ...branch, branchRootId: 'bare' }])).toEqual(['identifier']);
    expect(codes([{ ...branch, branchRootId: 'urn:root', sourceId: 'DOID' }])).toEqual([]);
    expect(codes([{ ...branch, sourceId: '   ' }])).toEqual(['identifier']);
    expect(codes([{ ...branch, source: '' }])).toEqual(['identifier']);
    expect(codes([{ sourceType: 'ontology-branch', branchRootId: 'urn:root' }])).toEqual([]);
    expect(codes([{ ...term, sourceId: 'bare' }])).toEqual(['identifier']);
    expect(codes([{ ...valueSet, sourceId: undefined }])).toEqual(['identifier']);
  });

  it('holds a branch depth to a whole number of levels, zero meaning every level', () => {
    expect(codes([{ ...branch, searchDepth: 0 }])).toEqual([]);
    expect(codes([{ ...branch, searchDepth: 3 }])).toEqual([]);
    for (const searchDepth of [-1, 1.5, Number.NaN, '2'])
      expect(codes([{ ...branch, searchDepth }])).toEqual(['depth']);
    // The Java libraries read a depth as an int, so the largest they hold is the largest allowed.
    expect(codes([{ ...branch, searchDepth: 2147483647 }])).toEqual([]);
    expect(codes([{ ...branch, searchDepth: 2147483648 }])).toEqual(['depth']);
    expect(codes([{ ...ontology, searchDepth: -1 }])).toEqual([]);
  });

  it('holds a property to its ontology and one of the three kinds of property', () => {
    for (const propertyKind of ['object', 'datatype', 'annotation'])
      expect(codes([{ ...property, propertyKind }])).toEqual([]);
    expect(codes([{ ...property, propertyKind: 'functional' }])).toEqual(['property']);
    expect(codes([{ ...property, ontologyId: '' }])).toEqual(['property']);
    expect(codes([{ ...term, propertyKind: 'functional' }])).toEqual([]);
  });

  it('keeps one IRI apart as a property of two kinds, as OWL lets it be', () => {
    expect(codes([property, { ...property, propertyKind: 'object' }])).toEqual([]);
    expect(codes([property, { ...property, sourceName: 'another label' }])).toEqual(['duplicate']);
  });

  it('refuses a source system that is not text', () => {
    expect(codes([{ ...ontology, sourceSystem: 'agroportal' }])).toEqual([]);
    for (const sourceSystem of ['', ' ', 7, null])
      expect(codes([{ ...ontology, sourceSystem }])).toEqual(['identifier']);
  });

  it('refuses a release that is not an object with a content hash', () => {
    expect(codes([{ ...ontology, version: ['hash'] }])).toEqual(['version']);
    expect(codes([{ ...ontology, version: {} }])).toEqual(['version']);
    expect(codes([{ ...ontology, version: { id: 'hash' } }])).toEqual([]);
  });

  it('validates per-source exclusions as absolute IRIs on ontologies and value sets', () => {
    expect(codes([{ ...ontology, exclusions: ['https://example.org/term/1'] }])).toEqual([]);
    expect(codes([{ ...valueSet, exclusions: ['https://example.org/term/2'] }])).toEqual([]);
    expect(codes([{ ...ontology, exclusions: ['not-an-iri'] }])).toEqual(['exclusions']);
    expect(codes([{ ...ontology, exclusions: ['https://example.org/term/1', 'not-an-iri'] }])).toEqual(['exclusions']);
    expect(codes([{ ...valueSet, exclusions: 'https://example.org/term/1' }])).toEqual(['exclusions']);
  });

  it('refuses a release whose date or declared version is not text, which the picker shows', () => {
    expect(
      codes([{ ...ontology, version: { id: 'hash', effectiveDate: '2026-01-01', declaredVersion: '1.2' } }]),
    ).toEqual([]);
    expect(codes([{ ...ontology, version: { id: 'hash', effectiveDate: 20260101 } }])).toEqual(['version']);
    expect(codes([{ ...ontology, version: { id: 'hash', declaredVersion: null } }])).toEqual(['version']);
  });

  it('refuses a release pinned on the current BioPortal, which serves none', () => {
    const version = { id: 'hash' };
    expect(codes([{ ...ontology, version, sourceSystem: 'bioportal' }])).toEqual([]);
    expect(codes([{ ...ontology, version, sourceSystem: 'bioportal-current' }])).toEqual(['version']);
  });

  it('refuses a branch operator the model does not know', () => {
    for (const operator of BRANCH_OPERATORS) expect(codes([{ ...branch, operator }])).toEqual([]);
    for (const operator of ['siblings', '', null]) expect(codes([{ ...branch, operator }])).toEqual(['operator']);
  });

  it('refuses a choice about inactive terms that is neither yes nor no', () => {
    for (const includeInactive of [true, false])
      expect(validateConstraints({ constraints: [ontology], actions: [], includeInactive })).toEqual([]);
    for (const includeInactive of ['true', 1, null])
      expect(validateConstraints({ constraints: [ontology], actions: [], includeInactive })).toEqual([
        { path: 'includeInactive', code: 'shape' },
      ]);
  });

  it('refuses the second of two constraints that say the same thing', () => {
    expect(validateConstraints({ constraints: [term, { ...term, sourceName: 'another label' }], actions: [] })).toEqual(
      [{ path: 'constraints/1', row: 2, code: 'duplicate' }],
    );
    expect(codes([term, { ...term, version: { id: 'pinned' } }])).toEqual([]);
  });

  it('refuses a row that is not a constraint of a known kind, and reads nothing more of it', () => {
    expect(codes([null, 'DOID', { sourceType: '' }, { sourceType: 'toString' }])).toEqual([
      'kind',
      'kind',
      'kind',
      'kind',
    ]);
  });

  describe('an action', () => {
    const remove = { action: 'delete', termUri: 'urn:term', sourceUri: 'urn:root', source: 'DOID', type: 'Value' };

    it('removes or moves one term of a named source', () => {
      expect(codes([], [remove, { ...remove, type: 'OntologyClass' }, { ...remove, action: 'move', to: 0 }])).toEqual(
        [],
      );
    });

    it('reads its source as an IRI that need not be absolute, as the legacy editor writes it', () => {
      expect(codes([], [{ ...remove, sourceUri: 'template' }])).toEqual([]);
      expect(
        codes(
          [],
          [
            { ...remove, to: 3 },
            { ...remove, action: 'move', to: 2147483647 },
          ],
        ),
      ).toEqual([]);
    });

    it.each([
      ['an unknown action', { action: 'rename' }],
      ['a term that is not an IRI', { termUri: 'bare' }],
      ['no source IRI', { sourceUri: ' ' }],
      ['no source', { source: undefined }],
      ['an unknown term type', { type: 'Class' }],
      ['a move with no position', { action: 'move' }],
      ['a move to a negative position', { action: 'move', to: -1 }],
      ['a move to a fractional position', { action: 'move', to: 1.5 }],
      ['a move past the largest Java int', { action: 'move', to: 2147483648 }],
      ['a delete with a position that is not one', { to: -1 }],
      ['a source that is not an IRI', { sourceUri: 'has space' }],
    ])('is refused with %s', (_, change) => {
      expect(validateConstraints({ constraints: [], actions: [remove, { ...remove, ...change }] })).toEqual([
        { path: 'actions/1', row: 2, code: 'action' },
      ]);
    });

    it('is refused when it is not an object', () => {
      expect(codes([], [null])).toEqual(['action']);
    });
  });

  it('refuses unknown version keys and invalid optional constraint fields', () => {
    expect(codes([{ ...ontology, version: { id: 'h', superseded: true } }])).toEqual(['version']);
    expect(codes([{ ...ontology, iri: 'not an iri' }])).toEqual(['identifier']);
    expect(codes([{ ...ontology, uri: 'not an iri' }])).toEqual(['identifier']);
    expect(codes([{ ...ontology, numTerms: null }])).toEqual([]);
    expect(codes([{ ...valueSet, numTerms: null }])).toEqual([]);
    expect(codes([{ ...ontology, numTerms: -1 }])).toEqual(['identifier']);
    expect(codes([{ ...ontology, numTerms: 2147483648 }])).toEqual(['identifier']);
    expect(codes([{ ...valueSet, numTerms: 1.5 }])).toEqual(['identifier']);
    for (const termType of ['OntologyClass', 'Value']) expect(codes([{ ...term, termType }])).toEqual([]);
    expect(codes([{ ...term, termType: 'Class' }])).toEqual(['identifier']);
  });
});

describe('the draft as the table shows it', () => {
  it('shows each row of a malformed draft as an empty object rather than failing', () => {
    expect(displayConstraints({ constraints: [null, { sourceType: 'ontology' }], actions: ['x'] })).toEqual({
      constraints: [{}, { sourceType: 'ontology' }],
      actions: [{}],
    });
    expect(displayConstraints({ constraints: 'none', actions: undefined })).toEqual({ constraints: [], actions: [] });
    expect(displayConstraints(null)).toEqual({ constraints: [], actions: [] });
  });
});
