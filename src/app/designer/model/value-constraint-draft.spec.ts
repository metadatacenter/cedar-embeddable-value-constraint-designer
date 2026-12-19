import {
  annotationProblems,
  buildValueConstraint,
  draftFingerprint,
  draftHasRules,
  locateFinding,
  newValueConstraintDraft,
  readValueConstraint,
  resetDraftRulesForFamily,
  ruleFailure,
  ruleProblems,
  valueConstraintToJson,
  valueConstraintToYaml,
  type ValueConstraintDraft,
} from './value-constraint-draft';
import type { BranchConstraint, BranchOperator, ControlledTermSet } from '../../search/constraint-set';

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

describe('value constraint draft: the order of controlled terms', () => {
  it('reads mixed values in the order the artifact states them and writes them back so', () => {
    const term = {
      sourceType: 'ontology-term' as const,
      sourceId: 'http://purl.obolibrary.org/obo/DOID_4',
      sourceName: 'disease',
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
        { name: 'rdfs:label', kind: 'literal', value: 'A' },
        { name: 'rdfs:label', kind: 'iri', value: 'not an iri' },
        { name: ' ', kind: 'literal', value: '' },
      ]),
    ).toEqual([
      { index: 1, control: 'name', key: 'annotations.nameUnique' },
      { index: 1, control: 'value', key: 'annotations.valueIri' },
      { index: 2, control: 'name', key: 'annotations.nameRequired' },
      { index: 2, control: 'value', key: 'annotations.valueRequired' },
    ]);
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
    '/_valueConstraints/regex',
    '/_valueConstraints/constructor',
    '/_valueConstraints/minValue/unknown',
    '/_annotations/missing',
    '/_annotations/http:~1~1www.w3.org~12000~101~1rdf-schema#comment/unknown',
    '/@context',
  ])('leaves %j unmapped', (location) => {
    expect(locateFinding(location, draft)).toBeNull();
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
