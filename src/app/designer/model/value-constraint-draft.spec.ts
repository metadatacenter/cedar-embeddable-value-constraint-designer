import { JsonSourcePolicy } from 'cedar-model-typescript-library';
import {
  buildValueConstraint,
  compositionError,
  draftComposes,
  draftHasRules,
  draftHasValues,
  liftOntologyExclusions,
  newValueConstraintDraft,
  readValueConstraint,
  resetDraftRulesForFamily,
  valueConstraintToJson,
  valueConstraintToYaml,
  type ValueConstraintDraft,
} from './value-constraint-draft';
import type {
  BranchConstraint,
  BranchOperator,
  ClassConstraint,
  ControlledTermSet,
  OntologyConstraint,
} from '../../search/constraint-set';

const ROOT = 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262';

function branch(operator?: BranchOperator): BranchConstraint {
  return {
    sourceType: 'ontology-branch',
    sourceId: 'NCIT',
    source: 'NCIT',
    branchRootId: ROOT,
    branchRootName: 'Neoplasm',
    searchDepth: 0,
    ...(operator ? { operator } : {}),
  };
}

function iriDraft(set: ControlledTermSet): ValueConstraintDraft {
  return { ...newValueConstraintDraft('iri'), name: 'Neoplasms', controlledTermSet: set };
}

/** The `_valueConstraints` object of the JSON a draft writes. */
function writtenConstraints(draft: ValueConstraintDraft): Record<string, unknown> {
  return valueConstraintToJson(draft)['_valueConstraints'] as Record<string, unknown>;
}

/** The coded entries the JSON a draft writes lists, one per constraint. */
function writtenValues(draft: ValueConstraintDraft): Array<Record<string, unknown>> {
  return writtenConstraints(draft)['values'] as Array<Record<string, unknown>>;
}

describe('value constraint draft: branch operators and inactive terms', () => {
  describe('branch operator', () => {
    for (const operator of ['is-a', 'descendant-of', 'descendant-leaf'] as const) {
      it(`carries ${operator} to the model and back through JSON and YAML`, () => {
        const draft = iriDraft({ constraints: [branch(operator)], actions: [] });
        expect(buildValueConstraint(draft).rules.branches[0]?.operator).toBe(operator);

        expect(writtenValues(draft)[0]?.['operator']).toBe(operator);

        const fromJson = readValueConstraint(valueConstraintToJson(draft));
        expect(fromJson.controlledTermSet.constraints[0]).toMatchObject({ sourceType: 'ontology-branch', operator });

        const yaml = valueConstraintToYaml(draft);
        expect(yaml).toContain(`operator: "${operator}"`);
        const fromYaml = readValueConstraint(yaml);
        expect(fromYaml.controlledTermSet.constraints[0]).toMatchObject({ sourceType: 'ontology-branch', operator });
      });
    }

    it('states no operator for a branch that states none, which selects as is-a does', () => {
      const draft = iriDraft({ constraints: [branch()], actions: [] });
      const model = buildValueConstraint(draft).rules.branches[0]!;
      expect(model.operator).toBeNull();
      expect(model.effectiveOperator).toBe('is-a');
      expect('operator' in writtenValues(draft)[0]!).toBe(false);
      expect('operator' in readValueConstraint(valueConstraintToJson(draft)).controlledTermSet.constraints[0]!).toBe(
        false,
      );
    });

    it('refuses an operator outside the three when reading', () => {
      const json = valueConstraintToJson(iriDraft({ constraints: [branch('descendant-of')], actions: [] }));
      const values = (json['_valueConstraints'] as Record<string, unknown>)['values'] as Array<Record<string, unknown>>;
      values[0]!['operator'] = 'subclass-of';
      expect(() => readValueConstraint(json)).toThrow(/branch operator/);
    });
  });

  describe('includeInactive', () => {
    it('carries true to the model and back through JSON and YAML', () => {
      const draft = iriDraft({ constraints: [branch()], actions: [], includeInactive: true });
      expect(buildValueConstraint(draft).rules.includeInactive).toBe(true);
      expect(writtenConstraints(draft)['includeInactive']).toBe(true);
      expect(readValueConstraint(valueConstraintToJson(draft)).controlledTermSet.includeInactive).toBe(true);

      const yaml = valueConstraintToYaml(draft);
      expect(yaml).toContain('includeInactive: true');
      expect(readValueConstraint(yaml).controlledTermSet.includeInactive).toBe(true);
    });

    it('writes nothing for false and reads an absent value as false', () => {
      const draft = iriDraft({ constraints: [branch()], actions: [] });
      expect(buildValueConstraint(draft).rules.includeInactive).toBe(false);
      expect('includeInactive' in writtenConstraints(draft)).toBe(false);
      expect(valueConstraintToYaml(draft)).not.toContain('includeInactive');
      const read = readValueConstraint(valueConstraintToJson(draft));
      expect('includeInactive' in read.controlledTermSet).toBe(false);
    });

    it('counts as a rule, so switching family asks first, and a switch resets it', () => {
      const draft = iriDraft({ constraints: [], actions: [], includeInactive: true });
      expect(draftHasRules(draft)).toBe(true);
      expect(draftHasRules(iriDraft({ constraints: [], actions: [] }))).toBe(false);
      const switched = resetDraftRulesForFamily(draft, 'text');
      expect(switched.controlledTermSet).toEqual({ constraints: [], actions: [] });
      const back = resetDraftRulesForFamily(switched, 'iri');
      expect(back.controlledTermSet.includeInactive).toBeUndefined();
    });
  });
});

const SELF = 'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444';
const TUMOURS = 'https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555';
const BENIGN = 'https://repo.metadatacenter.org/value-constraints/66666666-6666-4666-8666-666666666666';

const melanoma: ClassConstraint = {
  sourceType: 'ontology-term',
  sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
  sourceName: 'melanoma',
  label: 'melanoma',
  ontologyId: 'DOID',
  source: 'DOID',
  sourceSystem: 'bioportal',
  termType: 'OntologyClass',
};

const doid: OntologyConstraint = {
  sourceType: 'ontology',
  ontologyId: 'DOID',
  ontologyName: 'Human Disease Ontology',
  sourceSystem: 'bioportal',
};

/** A controlled-term draft with the given composition, named and identified as a stored one is. */
function composedDraft(overrides: Partial<ValueConstraintDraft>): ValueConstraintDraft {
  return {
    ...newValueConstraintDraft('iri'),
    id: SELF,
    name: 'Composed neoplasms',
    controlledTermSet: { constraints: [branch()], actions: [] },
    ...overrides,
  };
}

/** The draft read back from the JSON and from the YAML the given draft writes. */
function bothRoundTrips(draft: ValueConstraintDraft): ValueConstraintDraft[] {
  return [readValueConstraint(valueConstraintToJson(draft)), readValueConstraint(valueConstraintToYaml(draft))];
}

describe('value constraint draft: composition', () => {
  it('writes a reference as its exact id and version and reads it back through JSON and YAML', () => {
    const draft = composedDraft({ references: [{ id: TUMOURS, version: '1.2.0', name: 'Tumours' }] });
    expect(writtenValues(draft)).toContainEqual({ type: 'reference', id: TUMOURS, version: '1.2.0' });
    expect(valueConstraintToYaml(draft)).toContain('type: reference');
    for (const read of bothRoundTrips(draft)) {
      // The artifact does not store the name the author saw, so a reloaded reference has none.
      expect(read.references).toEqual([{ id: TUMOURS, version: '1.2.0' }]);
      expect(read.controlledTermSet.constraints).toHaveLength(1);
      expect(draftComposes(read)).toBe(true);
    }
  });

  it('writes a one-level intersection of terms and references and reads it back in order', () => {
    const draft = composedDraft({
      intersections: [
        {
          of: [
            { kind: 'term', term: melanoma },
            { kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } },
          ],
        },
      ],
    });
    const written = writtenValues(draft).find((entry) => entry['type'] === 'intersection')!;
    expect((written['of'] as Array<Record<string, unknown>>).map((operand) => operand['type'])).toEqual([
      'class',
      'reference',
    ]);
    for (const read of bothRoundTrips(draft)) {
      expect(read.intersections).toHaveLength(1);
      const [term, reference] = read.intersections[0]!.of;
      expect(term).toMatchObject({ kind: 'term', term: { sourceType: 'ontology-term', sourceId: melanoma.sourceId } });
      expect(reference).toEqual({ kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } });
    }
  });

  it('writes a top-level exclude of every kind and reads it back through JSON and YAML', () => {
    const draft = composedDraft({
      exclude: {
        terms: [doid, branch('descendant-leaf'), melanoma],
        references: [{ id: BENIGN, version: '2.0.0' }],
        intersections: [
          {
            of: [
              { kind: 'term', term: melanoma },
              { kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } },
            ],
          },
        ],
      },
    });
    const exclude = writtenConstraints(draft)['exclude'] as Array<Record<string, unknown>>;
    expect(exclude.map((entry) => entry['type'])).toEqual(['ontology', 'branch', 'class', 'reference', 'intersection']);
    for (const read of bothRoundTrips(draft)) {
      expect(read.exclude.terms.map((term) => term.sourceType)).toEqual([
        'ontology',
        'ontology-branch',
        'ontology-term',
      ]);
      expect(read.exclude.terms[1]).toMatchObject({ operator: 'descendant-leaf' });
      expect(read.exclude.references).toEqual([{ id: BENIGN, version: '2.0.0' }]);
      expect(read.exclude.intersections[0]!.of).toHaveLength(2);
    }
  });

  it('writes no exclude list for a draft that excludes nothing', () => {
    const draft = composedDraft({});
    expect('exclude' in writtenConstraints(draft)).toBe(false);
    expect(valueConstraintToYaml(draft)).not.toContain('exclude');
    expect(draftComposes(readValueConstraint(valueConstraintToJson(draft)))).toBe(false);
  });

  it('keeps includeInactive beside a composition', () => {
    const draft = composedDraft({
      controlledTermSet: { constraints: [], actions: [], includeInactive: true },
      references: [{ id: TUMOURS, version: '1.0.0' }],
      exclude: { terms: [melanoma], references: [], intersections: [] },
    });
    expect(writtenConstraints(draft)['includeInactive']).toBe(true);
    for (const read of bothRoundTrips(draft)) {
      expect(read.controlledTermSet).toEqual({ constraints: [], actions: [], includeInactive: true });
      expect(read.references).toHaveLength(1);
      expect(read.exclude.terms).toHaveLength(1);
    }
  });

  it('reads back exactly what it wrote, so a reloaded composition is not an unsaved change', () => {
    const draft = composedDraft({
      references: [{ id: TUMOURS, version: '1.0.0' }],
      intersections: [
        {
          of: [
            { kind: 'term', term: melanoma },
            { kind: 'term', term: doid },
          ],
        },
      ],
      exclude: { terms: [melanoma], references: [{ id: BENIGN, version: '2.0.0' }], intersections: [] },
    });
    const once = readValueConstraint(valueConstraintToJson(draft));
    const twice = readValueConstraint(valueConstraintToJson(once));
    const fromYaml = readValueConstraint(valueConstraintToYaml(once));
    expect(JsonSourcePolicy.stringify(twice)).toBe(JsonSourcePolicy.stringify(once));
    expect(JsonSourcePolicy.stringify(fromYaml)).toBe(JsonSourcePolicy.stringify(once));
  });

  it('counts a reference, a group or an exclusion as a rule, and a family switch clears them all', () => {
    const empty = composedDraft({ controlledTermSet: { constraints: [], actions: [] } });
    expect(draftHasRules(empty)).toBe(false);
    for (const overrides of [
      { references: [{ id: TUMOURS, version: '1.0.0' }] },
      { intersections: [{ of: [] }] },
      { exclude: { terms: [melanoma], references: [], intersections: [] } },
    ]) {
      expect(draftHasRules({ ...empty, ...overrides })).toBe(true);
    }
    const composed = composedDraft({
      references: [{ id: TUMOURS, version: '1.0.0' }],
      intersections: [{ of: [{ kind: 'term', term: melanoma }] }],
      exclude: { terms: [melanoma], references: [{ id: BENIGN, version: '2.0.0' }], intersections: [] },
    });
    const switched = resetDraftRulesForFamily(composed, 'text');
    expect(switched.references).toEqual([]);
    expect(switched.intersections).toEqual([]);
    expect(switched.exclude).toEqual({ terms: [], references: [], intersections: [] });
    expect(draftComposes(resetDraftRulesForFamily(switched, 'iri'))).toBe(false);
  });

  it('needs a value to admit: exclusions alone leave the values list empty', () => {
    const excludesOnly = composedDraft({
      controlledTermSet: { constraints: [], actions: [] },
      exclude: { terms: [melanoma], references: [], intersections: [] },
    });
    expect(draftHasValues(excludesOnly)).toBe(false);
    expect(() => buildValueConstraint(excludesOnly)).toThrow(/values/);
    expect(draftHasValues({ ...excludesOnly, references: [{ id: TUMOURS, version: '1.0.0' }] })).toBe(true);
  });

  it('refuses an intersection group of fewer than two operands, in values and in exclude', () => {
    const one = { of: [{ kind: 'term' as const, term: melanoma }] };
    for (const draft of [
      composedDraft({ intersections: [{ of: [] }] }),
      composedDraft({ intersections: [one] }),
      composedDraft({ exclude: { terms: [], references: [], intersections: [one] } }),
    ]) {
      expect(compositionError(draft)).toBe('valueConstraint.composition.errors.intersectionOperands');
      expect(() => buildValueConstraint(draft)).toThrow('valueConstraint.composition.errors.intersectionOperands');
    }
    const json = valueConstraintToJson(
      composedDraft({ intersections: [{ of: [...one.of, { kind: 'term', term: doid }] }] }),
    );
    const values = (json['_valueConstraints'] as Record<string, unknown>)['values'] as Array<Record<string, unknown>>;
    (values.find((entry) => entry['type'] === 'intersection')!['of'] as unknown[]).pop();
    expect(() => readValueConstraint(json)).toThrow(/at least two operands/);
  });

  it('refuses a reference to itself, to "latest" or to something that is not a value constraint', () => {
    expect(compositionError(composedDraft({ references: [{ id: SELF, version: '1.0.0' }] }))).toBe(
      'valueConstraint.composition.errors.selfReference',
    );
    expect(compositionError(composedDraft({ references: [{ id: TUMOURS, version: 'latest' }] }))).toBe(
      'valueConstraint.composition.errors.invalidVersion',
    );
    expect(
      compositionError(
        composedDraft({
          exclude: {
            terms: [],
            references: [{ id: 'https://repo.metadatacenter.org/templates/1', version: '1.0.0' }],
            intersections: [],
          },
        }),
      ),
    ).toBe('valueConstraint.composition.errors.invalidId');
    expect(compositionError(composedDraft({ references: [{ id: TUMOURS, version: '1.0.0' }] }))).toBeNull();
  });

  it('moves per-ontology exclusions to the top-level exclude list, which they are retired in favour of', () => {
    const legacy = composedDraft({
      controlledTermSet: {
        constraints: [{ ...doid, exclusions: ['http://purl.obolibrary.org/obo/DOID_4'] }],
        actions: [],
      },
    });
    const lifted = liftOntologyExclusions(legacy);
    expect(lifted.controlledTermSet.constraints[0]).not.toHaveProperty('exclusions');
    expect(lifted.exclude.terms).toEqual([
      expect.objectContaining({ sourceType: 'ontology-term', sourceId: 'http://purl.obolibrary.org/obo/DOID_4' }),
    ]);
    expect('exclusions' in writtenValues(legacy)[0]!).toBe(false);
    const exclude = writtenConstraints(legacy)['exclude'] as Array<Record<string, unknown>>;
    expect(exclude[0]).toMatchObject({ type: 'class', termIri: 'http://purl.obolibrary.org/obo/DOID_4' });

    const json = valueConstraintToJson(composedDraft({ controlledTermSet: { constraints: [doid], actions: [] } }));
    const values = (json['_valueConstraints'] as Record<string, unknown>)['values'] as Array<Record<string, unknown>>;
    values[0]!['exclusions'] = ['http://purl.obolibrary.org/obo/DOID_4'];
    expect(() => readValueConstraint(json)).toThrow();
  });
});
