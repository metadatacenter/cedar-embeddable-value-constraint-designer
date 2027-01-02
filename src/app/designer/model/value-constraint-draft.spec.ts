import { commands, historySeeds } from '../../../testing/seeded-history';
import { valueConstraintToYaml } from '../../../testing/value-constraint-yaml';
import { JsonSourcePolicy } from 'cedar-model-typescript-library';
import { SchemaArtifactValidator } from 'cedar-model-typescript-library/schema';
import {
  annotationProblems,
  buildValueConstraint,
  codedRulesArtifact,
  compositionError,
  draftComposes,
  draftHasRules,
  draftHasValues,
  liftOntologyExclusions,
  draftFingerprint,
  locateFinding,
  newValueConstraintDraft,
  readValueConstraint,
  referenceError,
  referenceKey,
  validateValueConstraintArtifact,
  resetDraftRulesForFamily,
  ruleFailure,
  ruleProblems,
  valueConstraintToJson,
  type IntersectionGroupDraft,
  type ValueConstraintDraft,
} from './value-constraint-draft';
import type { CevcdJsonObject } from '../../cevcd-public-api';
import type {
  BranchConstraint,
  BranchOperator,
  ClassConstraint,
  ControlledTermSet,
  OntologyConstraint,
} from '../../search/constraint-set';

const ROOT = 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';

function branch(operator?: BranchOperator): BranchConstraint {
  return {
    sourceType: 'ontology-branch',
    sourceId: 'NCIT',
    sourceSystem: 'bioportal',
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
  it('preserves implicit JSON systems and makes them explicit on YAML export', () => {
    const { sourceSystem, ...implicit } = branch();
    const draft = iriDraft({ constraints: [implicit], actions: [] });
    expect(writtenValues(draft)[0]).not.toHaveProperty('sourceSystem');
    const loaded = readValueConstraint(valueConstraintToYaml(draft));
    expect(writtenValues(loaded)[0]).toEqual({ ...writtenValues(draft)[0], sourceSystem });
    expect(valueConstraintToYaml(loaded)).toBe(valueConstraintToYaml(draft));
  });

  describe('branch operator', () => {
    for (const operator of ['is-a', 'descendant-of', 'descendant-leaf'] as const) {
      it(`carries ${operator} to the model and back through JSON and YAML`, () => {
        const draft = iriDraft({ constraints: [branch(operator)], actions: [] });
        expect(buildValueConstraint(draft).rules.branches[0]?.operator).toBe(operator);

        expect(writtenValues(draft)[0]?.['operator']).toBe(operator);

        const fromJson = readValueConstraint(valueConstraintToJson(draft));
        expect(fromJson.controlledTermSet.constraints[0]).toMatchObject({ sourceType: 'ontology-branch', operator });

        const yaml = valueConstraintToYaml(draft);
        // The model library decides whether the operator is quoted.
        expect(yaml).toMatch(new RegExp(`^ +operator: "?${operator}"?$`, 'm'));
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
/** The same identifier to the model's readers, which ignore case in the host. */
const RESPELLED_SELF = SELF.replace('https://repo', 'https://REPO');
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

  it('preserves interleaved values and exclusions when editing a branch', () => {
    const group: IntersectionGroupDraft = {
      of: [
        { kind: 'term', term: melanoma },
        { kind: 'term', term: doid },
      ],
    };
    const initial = valueConstraintToJson(
      composedDraft({
        controlledTermSet: { constraints: [melanoma, branch()], actions: [] },
        references: [{ id: TUMOURS, version: '1.0.0' }],
        intersections: [group],
        exclude: { terms: [doid, branch()], references: [{ id: BENIGN, version: '2.0.0' }], intersections: [group] },
      }),
    );
    const rules = initial['_valueConstraints'] as Record<string, unknown[]>;
    for (const key of ['values', 'exclude']) {
      const entries = rules[key]!;
      rules[key] = [entries[2], entries[0], entries[3], entries[1]];
    }
    const loaded = readValueConstraint(initial);
    expect(writtenConstraints(loaded)).toEqual(rules);
    const edited = {
      ...loaded,
      controlledTermSet: { constraints: [melanoma, branch('descendant-leaf')], actions: [] },
    };
    const written = writtenValues(edited);
    expect(written.map((entry) => entry['type'])).toEqual(['reference', 'class', 'intersection', 'branch']);
    expect(written[3]?.['operator']).toBe('descendant-leaf');
    expect(writtenConstraints(edited)['exclude']).toEqual(rules['exclude']);
    expect(writtenConstraints(readValueConstraint(valueConstraintToYaml(edited)))).toEqual(writtenConstraints(edited));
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
    expect(compositionError(composedDraft({ references: [{ id: RESPELLED_SELF, version: '1.0.0' }] }))).toBe(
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

describe('value constraint draft: the order of controlled terms', () => {
  it('reads mixed values in the order the artifact states them and writes them back so', () => {
    const term = {
      sourceType: 'ontology-term' as const,
      sourceId: 'http://purl.obolibrary.org/obo/DOID_4',
      sourceName: 'disease',
      sourceSystem: 'bioportal',
      label: 'disease',
      source: 'DOID',
      ontologyId: 'DOID',
      termType: 'OntologyClass' as const,
    };
    const draft = iriDraft({ constraints: [term, branch(), { ...term, sourceId: `${ROOT}0` }], actions: [] });
    expect(writtenValues(draft).map((entry) => entry['type'])).toEqual(['class', 'branch', 'class']);
    const read = readValueConstraint(valueConstraintToJson(draft));
    expect(read.controlledTermSet.constraints.map((entry) => entry.sourceType)).toEqual([
      'ontology-term',
      'ontology-branch',
      'ontology-term',
    ]);
    expect(valueConstraintToJson(read)).toEqual(valueConstraintToJson(draft));
    expect(readValueConstraint(valueConstraintToYaml(read)).controlledTermSet).toEqual(read.controlledTermSet);
  });
});

describe("value constraint draft: an ontology's service address", () => {
  const authored: OntologyConstraint = {
    sourceType: 'ontology',
    ontologyId: 'NCIT',
    ontologyName: 'NCI Thesaurus',
    sourceSystem: 'bioportal',
    iri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl',
  };

  it('writes a new ontology operand by its system, acronym, name and IRI, with no service address', () => {
    const draft = iriDraft({ constraints: [authored], actions: [] });
    const [entry] = writtenValues(draft);
    expect(entry).toMatchObject({
      type: 'ontology',
      sourceSystem: 'bioportal',
      sourceAcronym: 'NCIT',
      sourceName: 'NCI Thesaurus',
      sourceIri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl',
    });
    expect(entry).not.toHaveProperty('sourceUri');
    expect(JSON.stringify(valueConstraintToJson(draft))).not.toContain('data.bioontology.org');
    expect(valueConstraintToYaml(draft)).not.toContain('sourceUri');
    for (const read of bothRoundTrips(draft)) {
      expect(read.controlledTermSet.constraints).toEqual([
        expect.objectContaining({ ontologyId: 'NCIT', iri: authored.iri, sourceSystem: 'bioportal' }),
      ]);
      expect(read.controlledTermSet.constraints[0]).not.toHaveProperty('uri');
    }
  });

  it.each(['https://data.bioontology.org/ontologies/DOID', 'https://terms.example.org/doid'])(
    'reads a stored operand that states its address (%s) and writes the address back unchanged',
    (uri) => {
      const stored: OntologyConstraint = {
        sourceType: 'ontology',
        ontologyId: 'DOID',
        ontologyName: 'Human Disease Ontology',
        uri,
      };
      const json = valueConstraintToJson(iriDraft({ constraints: [stored], actions: [] }));
      const read = readValueConstraint(json);
      expect(read.controlledTermSet.constraints[0]).toMatchObject({ ontologyId: 'DOID', uri });
      expect(writtenValues(read)[0]).toMatchObject({ sourceAcronym: 'DOID', sourceUri: uri });
      expect(valueConstraintToJson(read)).toEqual(json);
    },
  );
});

describe('value constraint draft: problems named at their control', () => {
  const text = (changes: Partial<ValueConstraintDraft>) => ({
    ...newValueConstraintDraft('text'),
    name: 'T',
    ...changes,
  });
  const numeric = (changes: Partial<ValueConstraintDraft>) => ({
    ...newValueConstraintDraft('numeric'),
    name: 'N',
    ...changes,
  });

  it('names length, number, order and duration problems before the model is asked', () => {
    expect(ruleProblems(text({ minLength: Number.NaN, maxLength: -1 }))).toEqual([
      { setting: 'minLength', key: 'valueConstraint.errors.wholeNumber' },
      { setting: 'maxLength', key: 'valueConstraint.errors.wholeNumber' },
    ]);
    expect(ruleProblems(text({ minLength: 5, maxLength: 2 }))).toEqual([
      { setting: 'maxLength', key: 'valueConstraint.errors.lengthOrder' },
    ]);
    expect(ruleProblems(numeric({ minValue: 'ten', maxValue: '1e' }))).toEqual([
      { setting: 'minValue', key: 'valueConstraint.errors.number' },
      { setting: 'maxValue', key: 'valueConstraint.errors.number' },
    ]);
    expect(ruleProblems(numeric({ minValue: '10', maxValue: '9.5', decimalPlaces: 1.5 }))).toEqual([
      { setting: 'maxValue', key: 'valueConstraint.errors.valueOrder' },
      { setting: 'decimalPlaces', key: 'valueConstraint.errors.wholeNumber' },
    ]);
    const duration = { ...newValueConstraintDraft('duration'), name: 'D' };
    expect(ruleProblems({ ...duration, coarsestGranularity: 'hour', finestGranularity: 'day' })).toEqual([
      { setting: 'finestGranularity', key: 'valueConstraint.errors.granularityOrder' },
    ]);
    expect(ruleProblems({ ...duration, durationMin: 'P2D', durationMax: 'P1D' })).toEqual([
      { setting: 'maxValue', key: 'valueConstraint.errors.durationOrder' },
    ]);
    expect(ruleProblems({ ...duration, durationMin: 'P1M', durationMax: 'P30D' })).toEqual([
      { setting: 'maxValue', key: 'valueConstraint.errors.durationIncomparable' },
    ]);
    // Every draft these checks pass, the model accepts or refuses for a reason it names.
    expect(ruleProblems(numeric({ minValue: '1', maxValue: '2', decimalPlaces: 0 }))).toEqual([]);
  });

  it('places a refusal from the model at the rule it names and states it in a key, never in its English', () => {
    const refusal = (draft: ValueConstraintDraft) => {
      try {
        buildValueConstraint(draft);
      } catch (error: unknown) {
        return ruleFailure(draft, error);
      }
      return null;
    };
    expect(refusal(numeric({ datatype: 'xsd:int', minValue: '1.5' }))).toEqual({
      setting: 'minValue',
      key: 'valueConstraint.errors.numberType',
    });
    expect(ruleFailure(text({}), new Error('Invalid regex "(" at _valueConstraints/regex: unbalanced.'))).toEqual({
      setting: 'regex',
      key: 'valueConstraint.errors.regex',
    });
    expect(ruleFailure(numeric({}), new Error('Something unforeseen.'))).toEqual({
      setting: 'rules',
      key: 'valueConstraint.errors.invalidRules',
    });
  });

  it('places each annotation problem at its row and control', () => {
    expect(
      annotationProblems([
        { name: RDFS_LABEL, kind: 'literal', value: 'A' },
        { name: RDFS_LABEL, kind: 'iri', value: 'not an iri' },
        { name: ' ', kind: 'literal', value: '' },
        { name: 'note', kind: 'iri', value: 'not an iri' },
        { name: 'note', kind: 'literal', value: 'B' },
      ]),
    ).toEqual([
      { index: 1, control: 'name', key: 'annotations.nameUnique' },
      { index: 1, control: 'value', key: 'annotations.valueIri' },
      { index: 2, control: 'name', key: 'annotations.nameRequired' },
      { index: 2, control: 'value', key: 'annotations.valueRequired' },
      { index: 3, control: 'name', key: 'annotations.nameIri' },
      { index: 3, control: 'value', key: 'annotations.valueIri' },
      { index: 4, control: 'name', key: 'annotations.nameIri' },
    ]);
  });

  it.each(['https://example.org/note', RDFS_LABEL, 'urn:example:note', 'https://example.org/jegyzet/á'])(
    'takes %j as an annotation property',
    (name) => {
      expect(annotationProblems([{ name, kind: 'literal', value: 'A' }])).toEqual([]);
      expect(annotationProblems([{ name, kind: 'iri', value: 'https://example.org/a' }])).toEqual([]);
    },
  );

  it.each([
    ['note', 'annotations.nameIri'],
    ['rdfs:comment', 'annotations.nameIri'],
    ['ex:note', 'annotations.nameIri'],
    ['relative/path', 'annotations.nameIri'],
    ['/rooted/path', 'annotations.nameIri'],
    ['_:b0', 'annotations.nameIri'],
    ['https:missing-host', 'annotations.nameIri'],
    ['https://example.org/two words', 'annotations.nameIri'],
    [' https://example.org/note', 'annotations.nameIri'],
    ['', 'annotations.nameRequired'],
    ['  ', 'annotations.nameRequired'],
  ])('refuses %j as an annotation property, and writes no artifact with it', (name, key) => {
    for (const row of [
      { name, kind: 'literal', value: 'A' },
      { name, kind: 'iri', value: 'https://example.org/a' },
    ] as const) {
      expect(annotationProblems([row])).toEqual([{ index: 0, control: 'name', key }]);
      const draft = { ...newValueConstraintDraft('boolean'), name: 'Consent', annotations: [row] };
      expect(() => valueConstraintToJson(draft)).toThrow(key);
      expect(() => valueConstraintToYaml(draft)).toThrow(key);
    }
  });

  it('compares a draft holding a number JSON cannot hold without throwing', () => {
    const draft = text({ minLength: Number.NaN });
    expect(() => draftFingerprint(draft)).not.toThrow();
    expect(draftFingerprint(draft)).not.toBe(draftFingerprint(text({ minLength: null })));
  });

  it('keeps a pattern of spaces as written and counts it as a rule', () => {
    const draft = text({ regex: ' ' });
    expect(draftHasRules(draft)).toBe(true);
    expect(writtenConstraints(draft)['regex']).toBe(' ');
    expect(readValueConstraint(valueConstraintToYaml(draft)).regex).toBe(' ');
    expect(readValueConstraint(valueConstraintToJson(text({ regex: 'x\ny' }))).regex).toBe('x\ny');
  });
});

describe('value constraint draft: where a host finding points', () => {
  const draft: ValueConstraintDraft = {
    ...newValueConstraintDraft('numeric'),
    name: 'N',
    annotations: [{ name: 'http://www.w3.org/2000/01/rdf-schema#comment', kind: 'literal', value: 'C' }],
  };

  it.each([
    ['/schema:name', { setting: 'name', tab: 'rules' }],
    ['/schema:description', { setting: 'description', tab: 'rules' }],
    ['/schema:identifier', { setting: 'schemaIdentifier', tab: 'metadata' }],
    ['/@context/@language', { setting: 'language', tab: 'metadata' }],
    ['/_annotations', { setting: 'annotations', tab: 'annotations' }],
    ['/@context/_annotations', { setting: 'annotations', tab: 'annotations' }],
    [
      '/_annotations/http:~1~1www.w3.org~12000~101~1rdf-schema#comment',
      { setting: 'annotation-0-name', tab: 'annotations' },
    ],
    [
      '/_annotations/http:~1~1www.w3.org~12000~101~1rdf-schema#comment/@value',
      { setting: 'annotation-0-value', tab: 'annotations' },
    ],
    ['/_valueConstraints', { setting: 'rules', tab: 'rules' }],
    ['/_valueConstraints/minValue', { setting: 'minValue', tab: 'rules' }],
    ['/_valueConstraints/decimalPlace', { setting: 'decimalPlaces', tab: 'rules' }],
    ['/_valueConstraints/datatype', { setting: 'datatype', tab: 'rules' }],
  ])('maps %s', (location, target) => {
    expect(locateFinding(location, draft)).toEqual(target);
  });

  it.each([
    '',
    '/',
    'schema:name',
    '/properties/x',
    '/schema:name/x',
    '/schema:description/x',
    '/schema:identifier/x',
    // Untyped embedding hosts can omit a finding's location.
    undefined as unknown as string,
    'Xschema:name',
    '/@context/other',
    '/@context/_annotations/x',
    '/_valueConstraints/regex',
    '/_valueConstraints/constructor',
    '/_valueConstraints/minValue/unknown',
    '/_annotations/missing',
    '/_annotations/http:~1~1www.w3.org~12000~101~1rdf-schema#comment/unknown',
    '/@context',
  ])('leaves %j unmapped', (location) => {
    expect(locateFinding(location, draft)).toBeNull();
  });

  it.each([
    ['note', '/_annotations/note'],
    ['relative/path', '/_annotations/relative~1path'],
    ['_:b0', '/_annotations/_:b0'],
    ['', '/_annotations/'],
  ])('maps a finding about the refused annotation key %j to its row', (name, location) => {
    const rows: ValueConstraintDraft['annotations'] = [...draft.annotations, { name, kind: 'literal', value: 'A' }];
    expect(locateFinding(location, { ...draft, annotations: rows })).toEqual({
      setting: 'annotation-1-name',
      tab: 'annotations',
    });
  });

  it('follows the type the draft holds', () => {
    const duration = { ...newValueConstraintDraft('duration'), name: 'D' };
    expect(locateFinding('/_valueConstraints/finestGranularity', duration)).toEqual({
      setting: 'finestGranularity',
      tab: 'rules',
    });
    expect(locateFinding('/_valueConstraints/values/0', iriDraft({ constraints: [branch()], actions: [] }))).toEqual({
      setting: 'controlledTerms',
      tab: 'rules',
    });
  });
});

describe('seeded draft histories', () => {
  for (const seed of historySeeds(12)) {
    it(`round-trips each family and clears only its rules on a switch, seed ${seed}`, () => {
      const { a, b, c } = commands(seed, 1, 3)[0]!;
      const n = 1 + (a % 15),
        m = n + 1 + (b % 20);
      const ref = { id: TUMOURS, version: `1.${n}.${m}` };
      const coded = composedDraft({
        valueOrder: c % 2 ? ['references', 'terms', 'intersections'] : ['intersections', 'references', 'terms'],
        controlledTermSet: {
          constraints: [branch((['descendant-of', 'descendant-leaf', 'is-a'] as const)[a % 3])],
          actions: [],
          includeInactive: Boolean(b % 2),
        },
        references: [ref],
        intersections: [
          {
            of: [
              { kind: 'reference', reference: ref },
              { kind: 'term', term: melanoma },
            ],
          },
        ],
        exclude: {
          terms: [doid],
          references: [{ id: BENIGN, version: `2.${m}.0` }],
          intersections: [],
          order: ['references', 'terms'],
        },
      });
      const drafts = [
        { ...newValueConstraintDraft('text'), minLength: n, maxLength: m, regex: '^[A-Z]+$' },
        {
          ...newValueConstraintDraft('numeric'),
          minValue: String(n),
          maxValue: String(m),
          decimalPlaces: c % 3,
          unit: 'mg',
        },
        {
          ...newValueConstraintDraft('temporal'),
          datatype: 'xsd:dateTime',
          granularity: 'second' as const,
          timezoneEnabled: Boolean(a % 2),
        },
        {
          ...newValueConstraintDraft('duration'),
          durationMin: `PT${n}S`,
          durationMax: `PT${m}S`,
          coarsestGranularity: 'hour',
          finestGranularity: 'second',
        },
        newValueConstraintDraft('boolean'),
        coded,
      ];
      const annotations: ValueConstraintDraft['annotations'] = [
        { name: 'https://example.org/study', kind: 'literal', value: `Study ${n} / ${m}` },
        { name: 'https://example.org/source', kind: 'iri', value: `https://example.org/studies/${m}` },
      ];
      for (const [index, rules] of drafts.entries()) {
        const draft = { ...rules, annotations, name: `Draft ${seed}` };
        const next = drafts[(index + 1) % drafts.length]!.family;
        const stored = writtenConstraints(draft);
        expect(stored['datatype']).toBe(draft.datatype);
        expect(draftHasRules(draft)).toBe(draft.family !== 'boolean');
        for (const read of bothRoundTrips(draft)) {
          expect(read).toMatchObject({ family: draft.family, datatype: draft.datatype, name: draft.name, annotations });
          expect(writtenConstraints(read)).toEqual(stored);
          if (read.family === 'iri') {
            expect(read.references).toEqual([ref]);
            expect(read.valueOrder).toEqual(coded.valueOrder);
            expect(read.exclude.references).toEqual(coded.exclude.references);
            expect(read.intersections[0]!.of[0]).toEqual({ kind: 'reference', reference: ref });
          } else {
            expect(read).toMatchObject({
              minLength: draft.minLength,
              maxLength: draft.maxLength,
              regex: draft.regex,
              minValue: draft.minValue,
              maxValue: draft.maxValue,
              unit: draft.unit,
              decimalPlaces: draft.decimalPlaces,
              durationMin: draft.durationMin,
              durationMax: draft.durationMax,
              coarsestGranularity: draft.coarsestGranularity,
              finestGranularity: draft.finestGranularity,
            });
            if (read.family === 'temporal')
              expect([read.granularity, read.timezoneEnabled]).toEqual(['second', draft.timezoneEnabled]);
          }
          const changed = resetDraftRulesForFamily(read, next);
          expect(draftHasRules(changed)).toBe(false);
          expect(changed).toMatchObject({
            ...newValueConstraintDraft(next),
            id: read.id,
            name: draft.name,
            version: read.version,
            status: read.status,
            annotations,
          });
        }
      }
      expect(ruleProblems({ ...drafts[0]!, minLength: m, maxLength: n })).toContainEqual({
        setting: 'maxLength',
        key: 'valueConstraint.errors.lengthOrder',
      });
      expect(ruleProblems({ ...drafts[1]!, minValue: String(m), maxValue: String(n) })).toContainEqual({
        setting: 'maxValue',
        key: 'valueConstraint.errors.valueOrder',
      });
      expect(ruleProblems({ ...drafts[3]!, durationMin: `PT${m}S`, durationMax: `PT${n}S` })).not.toEqual([]);
      expect(compositionError({ ...coded, references: [{ ...ref, version: 'latest' }] })).not.toBeNull();
    });
  }
});

describe('draft validation at the host boundary', () => {
  it('reports incomplete literal annotations at the same controls as the imported draft', () => {
    const name = 'https://example.org/a~b';
    const doc = valueConstraintToJson(composedDraft({ annotations: [{ name, kind: 'literal', value: 'Note' }] }));
    for (const value of ['', '  ', '\u001c']) {
      const incomplete = { ...doc, _annotations: { [name]: { '@value': value } } };
      const read = readValueConstraint(incomplete);
      expect(annotationProblems(read.annotations)).toMatchObject([{ key: 'annotations.valueRequired' }]);
      const verdict = validateValueConstraintArtifact(incomplete);
      expect(verdict).toMatchObject({
        structurallyValid: true,
        valid: false,
        isValid: false,
        canSave: false,
        findings: [
          {
            code: 'valueRequired',
            category: 'completeness',
            path: '/_annotations/https:~1~1example.org~1a~0b/@value',
            message: expect.stringMatching(/\S/),
          },
        ],
      });
      expect(locateFinding(verdict.findings[0]!.path, read)).toEqual({
        setting: 'annotation-0-value',
        tab: 'annotations',
      });
    }
    expect(validateValueConstraintArtifact(doc).canSave).toBe(true);
  });

  /** An artifact as a host might hand it over, with `_annotations` in place of the ones it was written with. */
  const annotatedArtifact = (annotations: Record<string, Record<string, string>>): CevcdJsonObject => ({
    ...valueConstraintToJson(
      composedDraft({ annotations: [{ name: 'https://example.org/note', kind: 'literal', value: 'Note' }] }),
    ),
    _annotations: annotations,
  });

  it('places IRIs that need authoring repairs at the annotation key or value that holds them', () => {
    const doc = annotatedArtifact({
      'https://example.org:invalid/': { '@value': 'Note' },
      'https://example.org/link': { '@id': 'https:missing-host' },
    });
    const read = readValueConstraint(doc);
    const verdict = validateValueConstraintArtifact(doc);
    expect(verdict).toMatchObject({
      structurallyValid: true,
      canSave: false,
      valid: false,
      isValid: false,
      findings: [
        {
          code: 'nameIri',
          category: 'constraint',
          path: '/_annotations/https:~1~1example.org:invalid~1',
          message: expect.stringMatching(/\S/),
        },
        {
          code: 'valueIri',
          category: 'constraint',
          path: '/_annotations/https:~1~1example.org~1link/@id',
          message: expect.stringMatching(/\S/),
        },
      ],
    });
    expect(verdict.findings.map(({ path }) => locateFinding(path, read)?.setting)).toEqual([
      'annotation-0-name',
      'annotation-1-value',
    ]);
  });

  it.each([
    ['note', 'nameIri', '/_annotations/note'],
    ['https:missing-host', 'nameIri', '/_annotations/https:missing-host'],
    ['rdfs:comment', 'nameIri', '/_annotations/rdfs:comment'],
    ['ex:note', 'nameIri', '/_annotations/ex:note'],
    ['relative/path', 'nameIri', '/_annotations/relative~1path'],
    ['_:b0', 'nameIri', '/_annotations/_:b0'],
    ['', 'nameRequired', '/_annotations/'],
    [' ', 'nameRequired', '/_annotations/ '],
  ])('refuses the stored annotation key %j where SchemaArtifactValidator does', (name, code, path) => {
    for (const value of [{ '@value': 'Note' }, { '@id': 'https://example.org/a' }]) {
      const doc = annotatedArtifact({ 'https://example.org/good': { '@value': 'Good' }, [name]: value });
      expect(() => readValueConstraint(doc)).toThrow('An annotation key must be an absolute IRI');
      expect(validateValueConstraintArtifact(doc)).toEqual({
        findings: [{ code, category: 'structural', path, message: expect.stringMatching(/\S/) }],
        structurallyValid: false,
        canSave: false,
        valid: false,
        isValid: false,
      });
      const model = SchemaArtifactValidator.validate(doc, 'value-constraint');
      expect(model.canSave).toBe(false);
      expect(model.findings.map((finding) => finding.path)).toContain(path);
    }
  });

  it('reports a malformed value independently of a bad predicate on the same row', () => {
    const doc = annotatedArtifact({ 'ex:note': { '@id': 'relative' } });
    expect(validateValueConstraintArtifact(doc).findings).toMatchObject([
      { code: 'nameIri', path: '/_annotations/ex:note' },
      { code: 'invalidAnnotation', path: '/_annotations/ex:note/@id' },
    ]);
  });

  it.each([
    [{ '@id': 'urn:id', '@value': 'text' }, ''],
    [{ '@value': 'text', extra: 'x' }, ''],
    [{ '@value': 1 }, '/@value'],
    [{ '@id': 'relative' }, '/@id'],
    [{}, ''],
    [null, ''],
  ] as const)('refuses the annotation body %j at the model pointer', (body, suffix) => {
    const doc = { ...annotatedArtifact({}), _annotations: { 'https://example.org/a~b': body } } as CevcdJsonObject;
    const path = '/_annotations/https:~1~1example.org~1a~0b' + suffix;
    expect(() => readValueConstraint(doc)).toThrow(path);
    expect(validateValueConstraintArtifact(doc)).toMatchObject({
      canSave: false,
      structurallyValid: false,
      findings: [{ path, category: 'structural', code: 'invalidAnnotation' }],
    });
    expect(SchemaArtifactValidator.validate(doc, 'value-constraint').findings.map((finding) => finding.path)).toContain(
      path,
    );
  });

  it('refuses annotations their @context does not nest, as SchemaArtifactValidator does', () => {
    const doc = annotatedArtifact({ 'https://example.org/note': { '@value': 'Note' } });
    expect(validateValueConstraintArtifact(doc).canSave).toBe(true);
    const context = doc['@context'] as Record<string, string>;
    const unnested = Object.fromEntries(Object.entries(context).filter(([term]) => term !== '_annotations'));
    for (const stored of [unnested, { ...context, _annotations: 'https://example.org/annotations' }]) {
      const broken = { ...doc, '@context': stored };
      const verdict = validateValueConstraintArtifact(broken);
      expect(verdict).toEqual({
        findings: [
          {
            code: 'contextNest',
            category: 'structural',
            path: '/@context/_annotations',
            message: expect.stringContaining('@nest'),
          },
        ],
        structurallyValid: false,
        canSave: false,
        valid: false,
        isValid: false,
      });
      const model = SchemaArtifactValidator.validate(broken, 'value-constraint');
      expect(model.canSave).toBe(false);
      expect(model.findings.map((finding) => finding.path)).toContain('/@context/_annotations');
    }
    // Without annotations there is nothing to nest.
    expect(validateValueConstraintArtifact({ ...doc, '@context': unnested, _annotations: {} }).canSave).toBe(true);
    // Opening and rewriting the artifact states the term.
    const rewritten = valueConstraintToJson(readValueConstraint({ ...doc, '@context': unnested }));
    expect(rewritten['@context']).toHaveProperty('_annotations', '@nest');
  });

  it('writes IRI-keyed annotations nested by @context, valid and unchanged through JSON and YAML', () => {
    const annotations: ValueConstraintDraft['annotations'] = [
      { name: 'https://datacite.com/doi', kind: 'iri', value: 'https://doi.org/10.1234/abcd' },
      { name: 'http://www.w3.org/2000/01/rdf-schema#comment', kind: 'literal', value: 'Reviewed: yes, #1' },
    ];
    for (const rules of [
      composedDraft({}),
      ...(['text', 'numeric', 'temporal', 'duration', 'boolean'] as const).map((family) => ({
        ...newValueConstraintDraft(family),
        id: SELF,
        name: 'Annotated',
      })),
    ]) {
      const draft: ValueConstraintDraft = { ...rules, language: 'en', annotations };
      const json = valueConstraintToJson(draft);
      expect(json['_annotations']).toEqual({
        'https://datacite.com/doi': { '@id': 'https://doi.org/10.1234/abcd' },
        'http://www.w3.org/2000/01/rdf-schema#comment': { '@value': 'Reviewed: yes, #1' },
      });
      expect(Object.entries(json['@context'] as object).at(-1)).toEqual(['_annotations', '@nest']);
      expect(SchemaArtifactValidator.validate(json, 'value-constraint')).toMatchObject({ canSave: true, findings: [] });
      expect(validateValueConstraintArtifact(json)).toMatchObject({ canSave: true, findings: [] });
      for (const read of bothRoundTrips(draft)) {
        expect(read.annotations).toEqual(annotations);
        expect(valueConstraintToJson(read)).toEqual(json);
        const cleared = valueConstraintToJson({ ...read, annotations: [] });
        expect(cleared).not.toHaveProperty('_annotations');
        expect(cleared['@context']).not.toHaveProperty('_annotations');
        expect(SchemaArtifactValidator.validate(cleared, 'value-constraint').canSave).toBe(true);
      }
    }
  });

  it('distinguishes a saveable artifact, an incomplete name and structurally invalid rules', () => {
    const doc = valueConstraintToJson(composedDraft({}));
    const rejected = { canSave: false, valid: false, isValid: false };
    expect(validateValueConstraintArtifact(doc)).toEqual({
      findings: [],
      structurallyValid: true,
      canSave: true,
      valid: true,
      isValid: true,
    });
    // The JSON reader rejects an empty trimmed name before the completeness check.
    expect(validateValueConstraintArtifact({ ...doc, 'schema:name': '   ' })).toMatchObject({
      ...rejected,
      structurallyValid: false,
      findings: [
        { code: 'invalidValueConstraint', category: 'structural', message: expect.stringContaining('schema:name') },
      ],
    });
    // File separator is blank under CEDAR's TextPolicy, but JavaScript trim preserves it.
    expect(validateValueConstraintArtifact({ ...doc, 'schema:name': '\u001c' })).toEqual({
      ...rejected,
      structurallyValid: true,
      findings: [
        { code: 'missingName', category: 'completeness', path: '/schema:name', message: expect.stringMatching(/\S/) },
      ],
    });
    expect(validateValueConstraintArtifact({ ...doc, _valueConstraints: { datatype: 'unknown' } })).toEqual({
      ...rejected,
      structurallyValid: false,
      findings: [
        { code: 'invalidValueConstraint', category: 'structural', path: '', message: expect.stringMatching(/\S/) },
      ],
    });
  });

  for (const [family, path, setting, key] of [
    ['text', 'minLength', 'minLength', 'wholeNumber'],
    ['text', 'maxLength', 'maxLength', 'wholeNumber'],
    ['numeric', 'minValue', 'minValue', 'numberType'],
    ['numeric', 'maxValue', 'maxValue', 'numberType'],
    ['duration', 'minValue', 'minValue', 'invalidRules'],
    ['duration', 'maxValue', 'maxValue', 'invalidRules'],
    ['numeric', 'decimalPlace', 'decimalPlaces', 'numberType'],
    ['numeric', 'decimalPlaces', 'decimalPlaces', 'numberType'],
    ['numeric', 'numberType', 'datatype', 'numberType'],
    ['numeric', 'datatype', 'datatype', 'numberType'],
    ['boolean', 'datatype', 'rules', 'numberType'],
  ] as const) {
    it(`locates a rejected ${family} ${path} on its own control`, () => {
      const refusal = 'Invalid at /_valueConstraints/' + path;
      const draft = newValueConstraintDraft(family);
      for (const error of [refusal, new Error(refusal)])
        expect(ruleFailure(draft, error)).toEqual({ setting, key: 'valueConstraint.errors.' + key });
    });
  }

  it('only points at controls that exist for the entry and temporal precision', () => {
    const draft = iriDraft({ constraints: [branch(), melanoma], actions: [] });
    for (const property of ['operator', 'termMaxDepth']) {
      expect(locateFinding('/_valueConstraints/values/0/' + property, draft)).toEqual({
        tab: 'rules',
        setting: 'controlledTerms',
      });
      expect(locateFinding('/_valueConstraints/values/1/' + property, draft)).toBeNull();
    }
    expect(locateFinding('/_valueConstraints/values/0/source', draft)).toBeNull();
    const temporal = newValueConstraintDraft('temporal');
    const path = '/_valueConstraints/timezoneEnabled';
    expect(locateFinding(path, { ...temporal, datatype: 'xsd:date', granularity: 'month' })).toBeNull();
    expect(locateFinding(path, { ...temporal, datatype: 'xsd:dateTime', granularity: 'day' })).toBeNull();
    expect(locateFinding(path, { ...temporal, datatype: 'xsd:dateTime', granularity: 'second' })).toEqual({
      tab: 'rules',
      setting: 'timezoneEnabled',
    });
    expect(ruleProblems(temporal)).toEqual([]);
  });

  it('leaves an unreadable duration to strict model validation without inventing a range error', () => {
    const draft = { ...newValueConstraintDraft('duration'), name: 'Elapsed', durationMin: 'bad', durationMax: 'P1D' };
    expect(ruleProblems(draft)).toEqual([]);
    expect(() => valueConstraintToJson(draft)).toThrow();
  });

  it('uses both parts of the reference key and refuses invalid revisions and an empty id', () => {
    expect(newValueConstraintDraft().family).toBe('iri');
    expect(referenceKey({ id: TUMOURS, version: '2.0.1' })).toBe(TUMOURS + '@2.0.1');
    expect(referenceError({ id: ' ', version: '1.0.0' }, SELF)).toBe('valueConstraint.composition.errors.invalidId');
    expect(referenceError({ id: TUMOURS, version: '1.x' }, SELF)).toBe(
      'valueConstraint.composition.errors.invalidVersion',
    );
    expect(referenceError({ id: ' ' + TUMOURS + ' ', version: ' 1.0.0 ' }, SELF)).toBeNull();
  });

  it('preserves pins, annotations and links when the host supplies JSON text', () => {
    const version = { id: 'a'.repeat(64), effectiveDate: '2026-06-01', declaredVersion: 'release-6' };
    const links = { landingPage: 'https://example.org/doid' };
    const draft = composedDraft({
      controlledTermSet: { constraints: [{ ...doid, version, links }], actions: [] },
      annotations: [
        { name: 'https://example.org/ref', kind: 'iri', value: ROOT },
        { name: 'https://example.org/note', kind: 'literal', value: 'Note' },
      ],
    });
    const read = readValueConstraint(JSON.stringify(valueConstraintToJson(draft)));
    expect(read.controlledTermSet.constraints[0]).toMatchObject({ version, links });
    expect(read.annotations).toEqual(draft.annotations);
    expect(() =>
      buildValueConstraint({ ...draft, annotations: [{ name: '', kind: 'literal', value: 'note' }] }),
    ).toThrow('annotations.nameRequired');
  });

  it('does not duplicate an existing class exclusion when lifting ontology exclusions', () => {
    const draft = composedDraft({
      controlledTermSet: { constraints: [{ ...doid, exclusions: [melanoma.sourceId] }], actions: [] },
      exclude: { terms: [branch(), melanoma], references: [], intersections: [] },
    });
    const lifted = liftOntologyExclusions(draft);
    expect(lifted.exclude.terms).toEqual([branch(), melanoma]);
    expect(lifted.controlledTermSet.constraints).toEqual([doid]);
  });

  it('lifts each excluded term once per source and preserves authored metadata and order', () => {
    const existing = { id: BENIGN, version: '2.0.0' };
    const first = 'http://purl.obolibrary.org/obo/DOID_4';
    const second = 'http://purl.obolibrary.org/obo/DOID_7';
    const draft = composedDraft({
      controlledTermSet: {
        constraints: [
          { ...doid, exclusions: [first, melanoma.sourceId, first] },
          { ...doid, ontologyId: 'OTHER', ontologyName: 'Other', exclusions: [second, first] },
        ],
        actions: [],
      },
      exclude: { terms: [melanoma], references: [existing], intersections: [], order: ['references', 'terms'] },
    });
    const original = structuredClone(draft);
    const expected = [
      { type: 'reference', ...existing },
      { type: 'class', termIri: melanoma.sourceId, termLabel: melanoma.label },
      { type: 'class', termIri: first, sourceAcronym: 'DOID' },
      { type: 'class', termIri: second, sourceAcronym: 'OTHER' },
      { type: 'class', termIri: first, sourceAcronym: 'OTHER' },
    ];
    expect(writtenConstraints(draft)['exclude']).toMatchObject(expected);
    for (const read of bothRoundTrips(draft)) {
      expect(writtenConstraints(read)['exclude']).toMatchObject(expected);
      expect(read.controlledTermSet.constraints.every((row) => !('exclusions' in row))).toBe(true);
    }
    expect(draft).toEqual(original);
  });

  it('retains the source IRI, system and release when lifting a term that other sources also exclude', () => {
    const iri = 'https://example.org/ontology/doid';
    const version = { id: 'a'.repeat(64), effectiveDate: '2026-06-01', declaredVersion: 'release-6' };
    const term = { ...melanoma, iri, version };
    const draft = composedDraft({
      controlledTermSet: { constraints: [{ ...doid, iri, version, exclusions: [melanoma.sourceId] }], actions: [] },
      exclude: {
        terms: [
          { ...term, sourceSystem: 'agroportal' },
          { ...term, iri: 'https://example.org/other' },
          { ...term, version: { id: 'b'.repeat(64) } },
        ],
        references: [],
        intersections: [],
      },
    });
    const lifted = liftOntologyExclusions(draft);
    const expected = { sourceId: melanoma.sourceId, sourceSystem: 'bioportal', ontologyId: 'DOID', iri, version };
    expect(lifted.exclude.terms).toHaveLength(4);
    expect(lifted.exclude.terms[3]).toMatchObject(expected);
    for (const read of bothRoundTrips(draft)) {
      expect(read.exclude.terms).toHaveLength(4);
      expect(read.exclude.terms[3]).toMatchObject(expected);
    }
  });

  it('keeps a class exclusion even if a branch source identifier matches its IRI', () => {
    const draft = composedDraft({
      controlledTermSet: { constraints: [{ ...doid, exclusions: [melanoma.sourceId] }], actions: [] },
      exclude: { terms: [{ ...branch(), sourceId: melanoma.sourceId }], references: [], intersections: [] },
    });
    for (const read of bothRoundTrips(draft)) {
      expect(read.exclude.terms).toMatchObject([
        { sourceType: 'ontology-branch', branchRootId: ROOT },
        { sourceType: 'ontology-term', sourceId: melanoma.sourceId },
      ]);
    }
  });

  it('lifts only ontology exclusions in a mixed picker batch, leaving other rows untouched', () => {
    const unused = { ...doid, ontologyId: 'OTHER', ontologyName: 'Other' };
    const rows = [branch(), unused, { ...doid, exclusions: [melanoma.sourceId] }, melanoma];
    const draft = composedDraft({ controlledTermSet: { constraints: rows, actions: [] } });
    const lifted = liftOntologyExclusions(draft);
    expect(lifted.controlledTermSet.constraints).toEqual([rows[0], unused, doid, melanoma]);
    expect(lifted.exclude.terms).toMatchObject([{ sourceType: 'ontology-term', sourceId: melanoma.sourceId }]);
    expect(liftOntologyExclusions(lifted)).toBe(lifted);
    expect(writtenValues(draft).map((entry) => entry['type'])).toEqual(['branch', 'ontology', 'ontology', 'class']);
    for (const read of bothRoundTrips(draft)) {
      expect(read.exclude.terms).toMatchObject([{ sourceType: 'ontology-term', sourceId: melanoma.sourceId }]);
    }
  });
});

describe('single-rule edits and boundary values', () => {
  it('starts with blank metadata and gives a date no timezone control', () => {
    expect(newValueConstraintDraft('temporal')).toMatchObject({
      name: '',
      description: '',
      version: '0.0.1',
      status: 'bibo:draft',
      schemaIdentifier: '',
      language: '',
      timezoneEnabled: null,
    });
    expect(newValueConstraintDraft('numeric').timezoneEnabled).toBe(false);
    const text = {
      ...newValueConstraintDraft('text'),
      name: 'Sample',
      description: 'Test',
      status: null,
      version: '1.2.3',
    };
    for (const read of bothRoundTrips(text)) {
      expect(read).toMatchObject({
        description: 'Test',
        version: '1.2.3',
        controlledTermSet: { constraints: [], actions: [] },
        references: [],
        intersections: [],
        valueOrder: [],
      });
    }
    expect(draftFingerprint({ ...text, minLength: NaN })).not.toBe(draftFingerprint({ ...text, minLength: Infinity }));
  });

  it('detects each edit independently before a family switch, including a zero bound', () => {
    const edits: [ValueConstraintDraft['family'], Partial<ValueConstraintDraft>[]][] = [
      ['text', [{ minLength: 0 }, { maxLength: 0 }, { regex: ' ' }]],
      [
        'numeric',
        [{ datatype: 'xsd:int' }, { minValue: '0' }, { maxValue: '0' }, { decimalPlaces: 0 }, { unit: 'kg' }],
      ],
      ['temporal', [{ datatype: 'xsd:dateTime' }, { granularity: 'month' }, { timezoneEnabled: true }]],
      [
        'duration',
        [
          { durationMin: 'PT0S' },
          { durationMax: 'P1D' },
          { coarsestGranularity: 'day' },
          { finestGranularity: 'hour' },
        ],
      ],
    ];
    for (const [family, settings] of edits) {
      const draft = newValueConstraintDraft(family);
      expect(draftHasRules(draft)).toBe(false);
      for (const edit of settings) expect(draftHasRules({ ...draft, ...edit }), JSON.stringify(edit)).toBe(true);
    }
    expect(draftHasRules({ ...newValueConstraintDraft('numeric'), minValue: ' ', maxValue: ' ', unit: ' ' })).toBe(
      false,
    );
  });

  it('accepts equal and one-sided bounds without adding an order error to a malformed minimum', () => {
    const text = newValueConstraintDraft('text');
    for (const minLength of [0, 2147483647]) {
      expect(ruleProblems({ ...text, minLength, maxLength: minLength })).toEqual([]);
      expect(ruleProblems({ ...text, minLength })).toEqual([]);
    }
    expect(ruleProblems({ ...text, maxLength: 0 })).toEqual([]);
    expect(ruleProblems({ ...text, minLength: 2147483648, maxLength: 1 })).toEqual([
      { setting: 'minLength', key: 'valueConstraint.errors.wholeNumber' },
    ]);
    const numeric = newValueConstraintDraft('numeric');
    const blank = { ...numeric, name: 'Unbounded', minValue: ' ', maxValue: ' ', unit: ' ' };
    expect(writtenConstraints(blank)).toEqual({ datatype: 'xsd:decimal' });
    for (const [minValue, maxValue] of [
      [' 1.0 ', '1'],
      ['', '-1'],
      ['2', ''],
      ['2', '  '],
    ] as const)
      expect(ruleProblems({ ...numeric, minValue, maxValue })).toEqual([]);
    expect(ruleProblems({ ...numeric, minValue: 'oops', maxValue: '2' })).toEqual([
      { setting: 'minValue', key: 'valueConstraint.errors.number' },
    ]);
    const duration = newValueConstraintDraft('duration');
    expect(ruleProblems({ ...duration, coarsestGranularity: 'day' })).toEqual([]);
    expect(ruleProblems({ ...duration, finestGranularity: 'day' })).toEqual([]);
    expect(
      ruleProblems({
        ...duration,
        coarsestGranularity: 'day',
        finestGranularity: 'day',
        durationMin: 'P1D',
        durationMax: 'P1D',
      }),
    ).toEqual([]);
  });

  it('trims a numeric range, unit, identifier and language, preserving a blank regex as written', () => {
    const draft = {
      ...newValueConstraintDraft('numeric'),
      name: '  Mass  ',
      minValue: ' 2 ',
      maxValue: ' 7 ',
      unit: ' mg ',
      schemaIdentifier: '  Mass-1  ',
      language: ' en ',
      version: null,
    };
    for (const read of bothRoundTrips(draft))
      expect(read).toMatchObject({
        name: 'Mass',
        minValue: '2',
        maxValue: '7',
        unit: 'mg',
        schemaIdentifier: 'Mass-1',
        language: 'en',
        version: '0.0.1',
      });
    const text = { ...newValueConstraintDraft('text'), name: 'Spaces', regex: ' ' };
    expect(writtenConstraints(text)['regex']).toBe(' ');
    expect(writtenConstraints({ ...text, regex: '' })).not.toHaveProperty('regex');
  });

  it('round-trips the publication status and clears stale timezone settings for day precision', () => {
    const draft = {
      ...newValueConstraintDraft('temporal'),
      id: SELF,
      name: 'Visit',
      datatype: 'xsd:dateTime',
      granularity: 'day',
      timezoneEnabled: true,
      version: '1.0.0',
    } as const;
    for (const status of ['bibo:published', 'bibo:draft'] as const) {
      const dated = { ...draft, status };
      expect(writtenConstraints(dated)).not.toHaveProperty('timezoneEnabled');
      for (const read of bothRoundTrips(dated)) expect(read.status).toBe(status);
    }
    expect(writtenConstraints({ ...draft, datatype: 'xsd:date', granularity: 'month' })).not.toHaveProperty(
      'timezoneEnabled',
    );
    expect(writtenConstraints({ ...draft, granularity: 'second', timezoneEnabled: null })['timezoneEnabled']).toBe(
      false,
    );
  });

  it('writes a draft without optional metadata when the host clears the status and last annotation', () => {
    const draft = { ...newValueConstraintDraft('boolean'), name: 'Consent', status: null };
    const json = valueConstraintToJson(draft);
    expect(json['bibo:status']).toBe('bibo:draft');
    expect(json).not.toHaveProperty('_annotations');
    for (const read of bothRoundTrips(draft)) {
      expect(read).toMatchObject({ status: 'bibo:draft', annotations: [] });
      expect(read.controlledTermSet.constraints).toEqual([]);
      expect(read.exclude).toEqual({ terms: [], references: [], intersections: [] });
    }
  });
});

describe('draft finding locations and operand identity', () => {
  it('counts each kind of inclusion and exclusion independently', () => {
    const reference = { id: TUMOURS, version: '1.0.0' };
    const group: IntersectionGroupDraft = {
      of: [
        { kind: 'term', term: melanoma },
        { kind: 'term', term: doid },
      ],
    };
    const draft = newValueConstraintDraft('iri');
    expect(draftHasRules(composedDraft({}))).toBe(true);
    expect(draftHasValues(composedDraft({}))).toBe(true);
    expect(draftHasValues({ ...draft, references: [reference] })).toBe(true);
    expect(draftHasValues({ ...draft, intersections: [group] })).toBe(true);
    for (const part of [{ references: [reference] }, { intersections: [group] }, { terms: [doid] }]) {
      const excluded = { ...draft, exclude: { ...draft.exclude, ...part } };
      expect(draftHasRules(excluded)).toBe(true);
      expect(draftHasValues(excluded)).toBe(false);
    }
    expect(compositionError({ ...draft, references: [reference, { ...reference, version: 'latest' }] })).toBe(
      'valueConstraint.composition.errors.invalidVersion',
    );
  });

  it('preserves explicit source data after deleting a row from an interleaved list', () => {
    const links = { landingPage: 'https://example.org/terms' };
    const draft = composedDraft({
      controlledTermSet: {
        constraints: [
          { ...branch(), searchDepth: 4, links, sourceSystem: 'bioportal' },
          { ...melanoma, links, label: 'Skin cancer' },
          { ...doid, numTerms: 23 },
        ],
        actions: [],
      },
      references: [{ id: TUMOURS, version: '1.1.0' }],
      valueOrder: ['references', 'terms', 'terms', 'terms', 'terms'],
    });
    const read = readValueConstraint('  ' + JSON.stringify(valueConstraintToJson(draft)));
    expect(read.controlledTermSet.constraints).toMatchObject([
      { sourceSystem: 'bioportal', searchDepth: 4, links },
      { sourceSystem: 'bioportal', sourceName: 'melanoma', label: 'Skin cancer', links },
      { numTerms: 23 },
    ]);
    expect(read.valueOrder).toEqual(['references', 'terms', 'terms', 'terms']);
  });

  it('carries the ontology authority to each lifted exclusion alongside existing branches', () => {
    const draft = composedDraft({
      controlledTermSet: { constraints: [{ ...doid, exclusions: [melanoma.sourceId] }], actions: [] },
      exclude: { terms: [branch()], references: [], intersections: [] },
    });
    const lifted = liftOntologyExclusions(draft);
    expect(lifted.exclude.terms).toMatchObject([branch(), { sourceId: melanoma.sourceId, sourceSystem: 'bioportal' }]);
    expect(liftOntologyExclusions(lifted)).toBe(lifted);
  });

  it('decodes repeated pointer escapes and rejects stray suffixes and noncanonical row indexes', () => {
    const draft = composedDraft({ annotations: [{ name: 'https://example.org/b~c/d~e', kind: 'iri', value: ROOT }] });
    const row = '/_annotations/https:~1~1example.org~1b~0c~1d~0e';
    const two = iriDraft({ constraints: [melanoma, branch()], actions: [] });
    expect(locateFinding('/_valueConstraints/values/1', two)).toEqual({ setting: 'controlledTerms', tab: 'rules' });
    expect(locateFinding('/_valueConstraints/values/1.0', two)).toBeNull();
    expect(locateFinding('/_valueConstraints/datatype/0', two)).toBeNull();
    expect(locateFinding(row + '/@id', draft)).toEqual({ setting: 'annotation-0-value', tab: 'annotations' });
    for (const path of [
      row + '/@id/extra',
      row + '/unknown',
      '/@context/@language/extra',
      '/_valueConstraints/values/00',
      '/_valueConstraints/values/-0',
      '/_valueConstraints/values/0a',
      '/_valueConstraints/values/a0',
      '/_valueConstraints/values/0/operator/extra',
      '/_valueConstraints/exclude/0',
      '/_valueConstraints/values/',
      '/_valueConstraints/values/2',
    ]) {
      expect(locateFinding(path, draft), path).toBeNull();
    }
    expect(
      locateFinding(
        '/_valueConstraints/values/10',
        iriDraft({ constraints: Array.from({ length: 11 }, () => branch()), actions: [] }),
      ),
    ).toEqual({ setting: 'controlledTerms', tab: 'rules' });
  });

  it('refuses incomplete picker metadata at the missing property instead of inventing a value', () => {
    const root = { sourceType: 'ontology-branch', branchRootId: ROOT } as const;
    const term = { sourceType: 'ontology-term', sourceId: ROOT } as const;
    const cases: [OntologyConstraint | BranchConstraint | ClassConstraint, string][] = [
      [{ sourceType: 'ontology', ontologyId: 'DOID' }, 'ontology constraint requires a name'],
      [root, 'branch constraint requires a source'],
      [{ ...root, source: 'NCIT', branchRootName: 'Neoplasm' }, 'branch constraint requires an acronym'],
      [{ ...root, sourceId: 'NCIT' }, 'branch constraint requires a name'],
      [term, 'class constraint requires a label'],
      [{ ...term, sourceName: 'Neoplasm' }, 'class constraint requires a source'],
      [{ ...term, label: 'Neoplasm', ontologyId: 'NCIT' }, 'class constraint requires a preferred label'],
    ];
    for (const [row, error] of cases)
      expect(() => buildValueConstraint(iriDraft({ constraints: [row], actions: [] }))).toThrow(error);
  });

  it('omits an incomplete picker row from a group without dropping either valid operand', () => {
    const group: IntersectionGroupDraft = {
      of: [
        { kind: 'term', term: melanoma },
        { kind: 'term', term: { ...branch(), branchRootId: '' } },
        { kind: 'term', term: doid },
      ],
    };
    const draft = composedDraft({ intersections: [group] });
    for (const read of bothRoundTrips(draft))
      expect(read.intersections[0]?.of).toMatchObject([
        { kind: 'term', term: { sourceId: melanoma.sourceId } },
        { kind: 'term', term: { ontologyId: 'DOID' } },
      ]);
  });

  it('keeps a value distinct from an ontology class through JSON and YAML', () => {
    const draft = iriDraft({
      constraints: [
        {
          sourceType: 'ontology-term',
          sourceId: melanoma.sourceId,
          sourceName: 'melanoma',
          source: 'Study',
          ontologyId: 'Study',
          termType: 'Value',
        },
      ],
      actions: [],
    });
    expect(writtenValues(draft)[0]).toMatchObject({ termType: 'value', termIri: melanoma.sourceId });
    for (const read of bothRoundTrips(draft))
      expect(read.controlledTermSet.constraints).toMatchObject([{ termType: 'Value', sourceId: melanoma.sourceId }]);
  });

  it('resolves optional picker labels and drops incomplete rows without losing valid neighbours', () => {
    const draft = iriDraft({
      constraints: [
        { ...doid, ontologyId: '' },
        { ...melanoma, sourceId: '' },
        { ...branch(), branchRootId: '' },
        { sourceType: 'ontology-branch', branchRootId: ROOT, sourceId: 'NCIT', branchRootName: 'Neoplasm' },
        { sourceType: 'ontology-term', sourceId: melanoma.sourceId, sourceName: 'melanoma', ontologyId: 'DOID' },
      ],
      actions: [],
    });
    for (const read of bothRoundTrips(draft)) {
      expect(read.controlledTermSet.constraints).toMatchObject([
        { source: 'NCIT', branchRootId: ROOT, searchDepth: 0 },
        { source: 'DOID', termType: 'OntologyClass', label: 'melanoma' },
      ]);
    }
  });

  it('validates references nested only in excluded groups and preserves natural operand order', () => {
    const term = { kind: 'term', term: melanoma } as const;
    const group: IntersectionGroupDraft = {
      of: [term, { kind: 'reference', reference: { id: SELF, version: '1.0.0' } }],
    };
    const excluded = composedDraft({ exclude: { terms: [], references: [], intersections: [group] } });
    expect(compositionError(excluded)).toBe('valueConstraint.composition.errors.selfReference');
    const valid = composedDraft({
      references: [{ id: ' ' + TUMOURS + ' ', version: ' 1.0.0 ' }],
      intersections: [{ of: [term, { kind: 'term', term: doid }] }],
    });
    for (const read of bothRoundTrips(valid)) {
      expect(read.valueOrder).toEqual([]);
      expect(read.references).toMatchObject([{ id: TUMOURS, version: '1.0.0' }]);
    }
  });

  it('round-trips skos:prefLabel and skos:altLabel through JSON and YAML without dropping them', () => {
    const base = valueConstraintToJson({
      ...newValueConstraintDraft('text'),
      name: 'Specimen code',
      minLength: 2,
    }) as Record<string, unknown>;
    const enriched = {
      ...base,
      'skos:prefLabel': 'Specimen identifier',
      'skos:altLabel': ['Sample ID', 'Biospecimen code'],
    };
    const draft = readValueConstraint(enriched);
    expect(draft.preferredLabel).toBe('Specimen identifier');
    expect(draft.alternateLabels).toEqual(['Sample ID', 'Biospecimen code']);

    const json = valueConstraintToJson(draft) as Record<string, unknown>;
    expect(json['skos:prefLabel']).toBe('Specimen identifier');
    expect(json['skos:altLabel']).toEqual(['Sample ID', 'Biospecimen code']);

    const fromYaml = readValueConstraint(valueConstraintToYaml(draft));
    expect(fromYaml.preferredLabel).toBe('Specimen identifier');
    expect(fromYaml.alternateLabels).toEqual(['Sample ID', 'Biospecimen code']);
  });

  it('preserves picked branch ontologyName as sourceName when source is omitted', () => {
    const pickedBranch: BranchConstraint = {
      sourceType: 'ontology-branch',
      branchRootId: ROOT,
      branchRootName: 'Neoplasm',
      sourceId: 'NCIT',
      ontologyName: 'NCI Thesaurus',
      searchDepth: 2,
    };
    const draft = iriDraft({ constraints: [pickedBranch], actions: [] });
    expect(writtenValues(draft)[0]).toMatchObject({
      type: 'branch',
      sourceName: 'NCI Thesaurus',
    });
    for (const read of bothRoundTrips(draft)) {
      expect(read.controlledTermSet.constraints[0]).toMatchObject({
        sourceType: 'ontology-branch',
        sourceId: 'NCIT',
        source: 'NCI Thesaurus',
      });
    }
  });

  it('locates findings across interleaved composed values and non-empty exclusions', () => {
    const draft = composedDraft({
      controlledTermSet: { constraints: [melanoma, branch()], actions: [] },
      references: [{ id: TUMOURS, version: '1.0.0' }],
      intersections: [
        {
          of: [
            { kind: 'term', term: doid },
            { kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } },
          ],
        },
      ],
      valueOrder: ['references', 'terms', 'intersections', 'terms'],
      exclude: { terms: [branch(), melanoma], references: [], intersections: [] },
    });
    expect(locateFinding('/_valueConstraints/values/0/version', draft)).toEqual({
      tab: 'rules',
      setting: 'composition',
    });
    expect(locateFinding('/_valueConstraints/values/1/termMaxDepth', draft)).toBeNull();
    expect(locateFinding('/_valueConstraints/values/2/of/1/version', draft)).toEqual({
      tab: 'rules',
      setting: 'composition',
    });
    expect(locateFinding('/_valueConstraints/values/3/termMaxDepth', draft)).toEqual({
      tab: 'rules',
      setting: 'controlledTerms',
    });
    expect(locateFinding('/_valueConstraints/values/3/operator', draft)).toEqual({
      tab: 'rules',
      setting: 'controlledTerms',
    });
    expect(locateFinding('/_valueConstraints/exclude/0', draft)).toEqual({
      tab: 'rules',
      setting: 'exclude',
    });
    expect(locateFinding('/_valueConstraints/exclude/0/termMaxDepth', draft)).toEqual({
      tab: 'rules',
      setting: 'exclude',
    });
    expect(locateFinding('/_valueConstraints/exclude/1/termIri', draft)).toBeNull();
    expect(locateFinding('/_valueConstraints/exclude/2', draft)).toBeNull();
  });

  it('reports self-references and collects all findings together in validateValueConstraintArtifact', () => {
    const directSelf = structuredClone(
      valueConstraintToJson(
        composedDraft({
          controlledTermSet: { constraints: [], actions: [] },
          references: [{ id: TUMOURS, version: '1.0.0' }],
        }),
      ),
    );
    ((directSelf['_valueConstraints'] as Record<string, unknown>)['values'] as Array<Record<string, unknown>>)[0]![
      'id'
    ] = SELF;
    expect(validateValueConstraintArtifact(directSelf)).toMatchObject({
      structurallyValid: true,
      canSave: false,
      findings: [
        {
          code: 'selfReference',
          category: 'constraint',
          path: '/_valueConstraints/values/0',
        },
      ],
    });

    const nestedSelf = structuredClone(
      valueConstraintToJson(
        composedDraft({
          exclude: {
            terms: [],
            references: [],
            intersections: [
              {
                of: [
                  { kind: 'term', term: melanoma },
                  { kind: 'reference', reference: { id: TUMOURS, version: '1.0.0' } },
                ],
              },
            ],
          },
        }),
      ),
    );
    (
      ((nestedSelf['_valueConstraints'] as Record<string, unknown>)['exclude'] as Array<Record<string, unknown>>)[0]![
        'of'
      ] as Array<Record<string, unknown>>
    )[1]!['id'] = SELF;
    nestedSelf['schema:name'] = '\u001c';
    nestedSelf['_annotations'] = { 'https://example.org/bad': { '@id': 'https:missing-host' } };
    (nestedSelf['@context'] as Record<string, unknown>)['_annotations'] = '@nest';
    const verdict = validateValueConstraintArtifact(nestedSelf);
    expect(verdict.structurallyValid).toBe(true);
    expect(verdict.canSave).toBe(false);
    expect(verdict.findings.map((f) => [f.code, f.path])).toEqual([
      ['missingName', '/schema:name'],
      ['selfReference', '/_valueConstraints/exclude/0/of/1'],
      ['valueIri', '/_annotations/https:~1~1example.org~1bad/@id'],
    ]);
  });

  it('opens a value constraint that refers to itself in JSON and YAML, so its author can correct it', () => {
    const draft = composedDraft({
      references: [{ id: TUMOURS, version: '1.0.0' }],
      intersections: [
        {
          of: [
            { kind: 'term', term: melanoma },
            { kind: 'reference', reference: { id: TUMOURS, version: '1.1.0' } },
          ],
        },
      ],
    });
    for (const self of [SELF, RESPELLED_SELF]) {
      const json = JSON.stringify(valueConstraintToJson(draft)).replaceAll(TUMOURS, self);
      const yaml = valueConstraintToYaml(draft).replaceAll(TUMOURS, self);
      for (const source of [json, JSON.parse(json) as object, yaml]) {
        const opened = readValueConstraint(source);
        expect(opened.id).toBe(SELF);
        expect(opened.references).toMatchObject([{ id: self, version: '1.0.0' }]);
        expect(opened.intersections[0]!.of[1]).toMatchObject({ reference: { id: self, version: '1.1.0' } });
        expect(compositionError(opened)).toBe('valueConstraint.composition.errors.selfReference');
        expect(compositionError({ ...opened, references: [], intersections: [] })).toBeNull();
      }
      expect(validateValueConstraintArtifact(JSON.parse(json)).findings.map((f) => [f.code, f.path])).toEqual([
        ['selfReference', '/_valueConstraints/values/1'],
        ['selfReference', '/_valueConstraints/values/2/of/1'],
      ]);
    }
  });

  it('serializes codedRulesArtifact without failing on invalid annotations or missing metadata', () => {
    const draft = composedDraft({
      name: '',
      annotations: [{ name: '', kind: 'iri', value: 'not an iri' }],
    });
    const artifact = codedRulesArtifact(draft) as Record<string, unknown>;
    expect(artifact).toHaveProperty('_valueConstraints');
    expect(artifact).not.toHaveProperty('_annotations');
  });
});
