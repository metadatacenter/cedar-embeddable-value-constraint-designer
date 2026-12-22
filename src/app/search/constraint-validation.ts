import { TextPolicy, IdentifierPolicy, readConstraintLinks } from 'cedar-model-typescript-library/policy';
import { ControlledTermSet, isBranchOperator } from './constraint-set';
import { constraintIdentity } from './constraint-presentation';
import { SearchKind } from './search-types';

export interface ConstraintIssue {
  path: string;
  code: string;
  row?: number;
}
const kinds: Record<string, SearchKind> = {
  ontology: 'ontology',
  'ontology-branch': 'branch',
  'ontology-term': 'class',
  'value-set': 'valueSet',
  'ontology-property': 'property',
};
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && !TextPolicy.isBlank(value);
/** Absolute IRIs, including URNs and Unicode; spaces, controls and malformed escapes are not identifiers. */
export const validIri = (value: unknown): value is string =>
  typeof value === 'string' && IdentifierPolicy.isValid(value);
/**
 * An action's `sourceUri`, as the model library reads it: an IRI, which need not be absolute, since
 * the legacy editor writes `template` there.
 */
const validReference = (value: unknown): value is string => {
  if (!text(value)) return false;
  try {
    IdentifierPolicy.assertIri(value, 'sourceUri');
    return true;
  } catch {
    return false;
  }
};
/** The largest value a Java `int` holds, which is how the Java libraries read a depth and a position. */
const JAVA_INT_MAX = 2147483647;
/** A whole number from zero to the largest Java `int`. */
const position = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= JAVA_INT_MAX;
const VERSION_KEYS = new Set(['id', 'effectiveDate', 'declaredVersion']);
/** A version holds only the triple, with text labels wherever given, matching the Java reader. */
const validVersion = (version: unknown): boolean => {
  if (!record(version) || !text(version['id'])) return false;
  for (const key in version) {
    if (Object.hasOwn(version, key) && !VERSION_KEYS.has(key)) return false;
  }
  return (
    (version['effectiveDate'] === undefined || typeof version['effectiveDate'] === 'string') &&
    (version['declaredVersion'] === undefined || typeof version['declaredVersion'] === 'string')
  );
};

export function validateConstraints(
  value: unknown,
  maximum?: number,
  types?: readonly SearchKind[],
): readonly ConstraintIssue[] {
  const issues: ConstraintIssue[] = [];
  if (!record(value) || !Array.isArray(value['constraints']) || !Array.isArray(value['actions']))
    return [{ path: '', code: 'shape' }];
  if (value['includeInactive'] !== undefined && typeof value['includeInactive'] !== 'boolean')
    return [{ path: 'includeInactive', code: 'shape' }];
  if (maximum !== undefined && value['constraints'].length > maximum)
    issues.push({ path: 'constraints', code: 'maximum' });
  const identities = new Set<string>();
  value['constraints'].forEach((constraint: unknown, index: number) => {
    const add = (code: string) => issues.push({ path: `constraints/${index}`, row: index + 1, code });
    if (!record(constraint) || !text(constraint['sourceType']) || !Object.hasOwn(kinds, constraint['sourceType'])) {
      add('kind');
      return;
    }
    const c = constraint;
    // A row's links are that row's fault, so they are reported against it: the set as a whole is
    // still a set, and an author can remove the row.
    if (c['links'] !== undefined) {
      try {
        readConstraintLinks(c['links']);
      } catch {
        add('links');
      }
    }
    const kind = kinds[String(c['sourceType'])];
    if (types && (kind === undefined || !types.includes(kind))) add('disabled');
    const identifier =
      c['sourceType'] === 'ontology'
        ? text(c['ontologyId'])
        : validIri(c['sourceType'] === 'ontology-branch' ? c['branchRootId'] : c['sourceId']);
    if (!identifier) add('identifier');
    if (
      c['sourceType'] === 'ontology-branch' &&
      ((c['sourceId'] !== undefined && !text(c['sourceId'])) || (c['source'] !== undefined && !text(c['source'])))
    )
      add('identifier');
    if (c['sourceSystem'] !== undefined && !text(c['sourceSystem'])) add('identifier');
    if (c['iri'] !== undefined && !validIri(c['iri'])) add('identifier');
    if (c['sourceType'] === 'ontology' && c['uri'] !== undefined && !validIri(c['uri'])) add('identifier');
    if (
      (c['sourceType'] === 'ontology' || c['sourceType'] === 'value-set') &&
      c['numTerms'] !== undefined &&
      c['numTerms'] !== null &&
      !position(c['numTerms'])
    )
      add('identifier');
    if (
      (c['sourceType'] === 'ontology' || c['sourceType'] === 'value-set') &&
      c['exclusions'] !== undefined &&
      (!Array.isArray(c['exclusions']) || !c['exclusions'].every((entry) => validIri(entry)))
    )
      add('exclusions');
    if (
      c['sourceType'] === 'ontology-term' &&
      c['termType'] !== undefined &&
      !['OntologyClass', 'Value'].includes(c['termType'] as string)
    )
      add('identifier');
    if (c['version'] !== undefined && (!validVersion(c['version']) || c['sourceSystem'] === 'bioportal-current'))
      add('version');
    if (c['sourceType'] === 'ontology-branch' && c['searchDepth'] !== undefined && !position(c['searchDepth']))
      add('depth');
    if (c['sourceType'] === 'ontology-branch' && c['operator'] !== undefined && !isBranchOperator(c['operator']))
      add('operator');
    if (
      c['sourceType'] === 'ontology-property' &&
      (!text(c['ontologyId']) || !['object', 'datatype', 'annotation'].includes(c['propertyKind'] as string))
    )
      add('property');
    const identity = constraintIdentity(c as unknown as ControlledTermSet['constraints'][number]);
    if (identities.has(identity)) add('duplicate');
    identities.add(identity);
  });
  value['actions'].forEach((action: unknown, index: number) => {
    if (
      !record(action) ||
      !['delete', 'move'].includes(action['action'] as string) ||
      !validIri(action['termUri']) ||
      !validReference(action['sourceUri']) ||
      !text(action['source']) ||
      !['OntologyClass', 'Value'].includes(action['type'] as string) ||
      // A move is no longer authored, but a stored one is read and written back unchanged, so it stays
      // valid and needs its position. A delete needs none, but the Java reader reads one wherever it
      // is given.
      (action['action'] === 'move' ? !position(action['to']) : action['to'] !== undefined && !position(action['to']))
    ) {
      issues.push({ path: `actions/${index}`, row: index + 1, code: 'action' });
    }
  });
  return issues;
}

/** A safe projection for rendering only. Validation and emission always use the unmodified draft. */
export function displayConstraints(value: unknown): ControlledTermSet {
  if (!record(value)) return { constraints: [], actions: [] };
  return {
    constraints: (Array.isArray(value['constraints']) ? value['constraints'] : []).map((c) => (record(c) ? c : {})),
    actions: (Array.isArray(value['actions']) ? value['actions'] : []).map((a) => (record(a) ? a : {})),
    ...(value['includeInactive'] === true ? { includeInactive: true } : {}),
  } as unknown as ControlledTermSet;
}
