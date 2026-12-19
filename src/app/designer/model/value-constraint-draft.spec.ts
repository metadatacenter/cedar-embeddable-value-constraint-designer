import {
  buildValueConstraint,
  draftHasRules,
  newValueConstraintDraft,
  readValueConstraint,
  resetDraftRulesForFamily,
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
