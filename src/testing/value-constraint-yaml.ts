import { CedarWriters } from 'cedar-model-typescript-library';
import { buildValueConstraint, type ValueConstraintDraft } from '../app/designer/model/value-constraint-draft';

/** A draft as the full YAML document a host may hand the designer to open. */
export function valueConstraintToYaml(draft: ValueConstraintDraft): string {
  return CedarWriters.yaml().getStrict().getValueConstraintWriter().getAsYamlString(buildValueConstraint(draft), false);
}
