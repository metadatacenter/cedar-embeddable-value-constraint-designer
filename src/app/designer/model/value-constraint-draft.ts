import {
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  BioportalTermType,
  CedarValueConstraintId,
  CedarWriters,
  ControlledTermBranchBuilder,
  ControlledTermClassBuilder,
  ControlledTermOntologyBuilder,
  ControlledTermVersion,
  DurationPolicy,
  durationUnits,
  IdentifierPolicy,
  Iri,
  JsonNode,
  JsonSourcePolicy,
  JsonValueConstraintReader,
  ModelDrafts,
  NumberType,
  NumericPolicy,
  sameIri,
  SchemaVersion,
  TemporalDefaultPolicy,
  TemporalGranularityUnit,
  TextPolicy,
  ValueConstraint,
  type ValueConstraintAtomicCodedEntry,
  ValueConstraintBuilder,
  type ValueConstraintCodedEntry,
  ValueConstraintCodedIntersection,
  ValueConstraintCodedReference,
  ValueConstraintFamily,
  ValueConstraintReference,
  ValueConstraintRules,
  YamlSourcePolicy,
  YamlValueConstraintReader,
} from 'cedar-model-typescript-library';
import en from '../../../assets/i18n/en.json';
import type { CevcdArtifactFinding, CevcdArtifactVerdict, CevcdJsonObject } from '../../cevcd-public-api';
import { constraintIdentity } from '../../search/constraint-presentation';
import type { ClassConstraint, ControlledTermConfig, ControlledTermSet } from '../../search/constraint-set';

export type ValueConstraintFamilyId = ValueConstraintFamily;
export type TemporalDatatype = 'xsd:date' | 'xsd:time' | 'xsd:dateTime';
export type TemporalGranularity = TemporalGranularityUnit;

export const NUMERIC_TYPES: readonly string[] = NumberType.values().map((type) => type.getValue()!);

export interface ValueConstraintAnnotation {
  name: string;
  kind: 'literal' | 'iri';
  value: string;
}

/**
 * The exact published revision `{ id, version }` of another controlled-term value constraint. The
 * name, description and status are what the author saw when choosing it. The artifact does not
 * store them, so a reloaded reference reads them from the host.
 */
export interface ValueConstraintReferenceDraft {
  id: string;
  version: string;
  name?: string;
  description?: string;
  status?: string;
}

/** One operand of an intersection group: a term, branch or ontology, or a referenced revision. */
export type IntersectionOperandDraft =
  { kind: 'term'; term: ControlledTermConfig } | { kind: 'reference'; reference: ValueConstraintReferenceDraft };

/** A group admitting only the terms every one of its operands admits. It needs at least two. */
export interface IntersectionGroupDraft {
  of: IntersectionOperandDraft[];
}

// The three sections are edited separately but share one ordered array on the wire.
type EntryGroup = 'terms' | 'references' | 'intersections';

/** The entries of the top-level `exclude` list, grouped as the designer edits them. */
export interface ExcludeDraft {
  order?: EntryGroup[];
  terms: ControlledTermConfig[];
  references: ValueConstraintReferenceDraft[];
  intersections: IntersectionGroupDraft[];
}

/** The smallest number of operands an intersection group takes. */
export const MINIMUM_INTERSECTION_OPERANDS = 2;

export function emptyExclude(): ExcludeDraft {
  return { terms: [], references: [], intersections: [] };
}

export interface ValueConstraintDraft {
  id: string | null;
  name: string;
  description: string;
  version: string | null;
  status: 'bibo:draft' | 'bibo:published' | null;
  previousVersion: string | null;
  derivedFrom: string | null;
  createdOn: string | null;
  createdBy: string | null;
  lastUpdatedOn: string | null;
  modifiedBy: string | null;
  schemaIdentifier: string;
  preferredLabel: string | null;
  alternateLabels: string[] | null;
  language: string;
  annotations: ValueConstraintAnnotation[];
  family: ValueConstraintFamilyId;
  datatype: string;
  minLength: number | null;
  maxLength: number | null;
  regex: string;
  minValue: string;
  maxValue: string;
  decimalPlaces: number | null;
  unit: string;
  granularity: TemporalGranularity;
  timezoneEnabled: boolean | null;
  coarsestGranularity: string | null;
  finestGranularity: string | null;
  durationMin: string | null;
  durationMax: string | null;
  valueOrder: EntryGroup[];
  /** The flat class, branch and ontology entries of `values`, and whether inactive terms are admitted. */
  controlledTermSet: ControlledTermSet;
  /** The `reference` entries of `values`. */
  references: ValueConstraintReferenceDraft[];
  /** The one-level `intersection` entries of `values`. */
  intersections: IntersectionGroupDraft[];
  /** The top-level `exclude` list. */
  exclude: ExcludeDraft;
}

/** A problem with one annotation row: the row, counted from 0, the control at fault and the message key. */
export interface AnnotationProblem {
  readonly index: number;
  readonly control: 'name' | 'value';
  readonly key: string;
}

/**
 * Every problem with the annotation rows, each at the row and control that holds it. A row's name is
 * the predicate it states, so a compact name is ambiguous even if it passes the ordinary IRI check.
 */
export function annotationProblems(rows: readonly ValueConstraintAnnotation[]): AnnotationProblem[] {
  const problems: AnnotationProblem[] = [];
  const names = new Set<string>();
  rows.forEach((row, index) => {
    if (TextPolicy.isBlank(row.name)) problems.push({ index, control: 'name', key: 'annotations.nameRequired' });
    else if (!IdentifierPolicy.isValidAnnotationKey(row.name) || !IdentifierPolicy.isValidAuthoringIri(row.name))
      problems.push({ index, control: 'name', key: 'annotations.nameIri' });
    else if (names.has(row.name)) problems.push({ index, control: 'name', key: 'annotations.nameUnique' });
    names.add(row.name);
    if (TextPolicy.isBlank(row.value)) problems.push({ index, control: 'value', key: 'annotations.valueRequired' });
    else if (row.kind === 'iri' && !IdentifierPolicy.isValidAuthoringIri(row.value))
      problems.push({ index, control: 'value', key: 'annotations.valueIri' });
  });
  return problems;
}

export function annotationError(rows: readonly ValueConstraintAnnotation[]): string | null {
  return annotationProblems(rows)[0]?.key ?? null;
}

/**
 * The control of the rules a problem is shown at, or `rules` when no one control holds it. A
 * duration's bounds are its `minValue` and `maxValue`, as a numeric constraint's are.
 */
export type RuleSetting =
  | 'minLength'
  | 'maxLength'
  | 'regex'
  | 'datatype'
  | 'minValue'
  | 'maxValue'
  | 'decimalPlaces'
  | 'coarsestGranularity'
  | 'finestGranularity'
  | 'rules';

/** A problem with the rules, at the control that holds it, stated by a translation key. */
export interface RuleProblem {
  readonly setting: RuleSetting;
  readonly key: string;
}

/** The largest value a Java `int` holds, which is how the Java libraries read a length or a count. */
const JAVA_INT_MAX = 2147483647;

const wholeNumber = (value: number | null): boolean =>
  value === null || (Number.isInteger(value) && value >= 0 && value <= JAVA_INT_MAX);

const numberText = (text: string): boolean => {
  try {
    NumericPolicy.value(text);
    return true;
  } catch {
    return false;
  }
};

/**
 * The problems with a draft's rules that the designer can name itself, each at its control.
 *
 * The model library refuses the same drafts, but says why in English and only for the first
 * problem it meets. These checks state each problem in the author's language beside the control
 * that holds it. A rule the model refuses for a reason not checked here is reported by
 * `ruleFailure`.
 */
export function ruleProblems(draft: ValueConstraintDraft): RuleProblem[] {
  const problems: RuleProblem[] = [];
  switch (draft.family) {
    case 'text': {
      const { minLength, maxLength } = draft;
      if (!wholeNumber(minLength)) problems.push({ setting: 'minLength', key: 'valueConstraint.errors.wholeNumber' });
      if (!wholeNumber(maxLength)) problems.push({ setting: 'maxLength', key: 'valueConstraint.errors.wholeNumber' });
      else if (minLength !== null && maxLength !== null && wholeNumber(minLength) && minLength > maxLength)
        problems.push({ setting: 'maxLength', key: 'valueConstraint.errors.lengthOrder' });
      break;
    }
    case 'numeric': {
      const min = draft.minValue.trim();
      const max = draft.maxValue.trim();
      const minNumber = min === '' || numberText(min);
      if (!minNumber) problems.push({ setting: 'minValue', key: 'valueConstraint.errors.number' });
      if (max !== '' && !numberText(max)) problems.push({ setting: 'maxValue', key: 'valueConstraint.errors.number' });
      else if (min !== '' && max !== '' && minNumber && NumericPolicy.compare(min, max) > 0)
        problems.push({ setting: 'maxValue', key: 'valueConstraint.errors.valueOrder' });
      if (!wholeNumber(draft.decimalPlaces))
        problems.push({ setting: 'decimalPlaces', key: 'valueConstraint.errors.wholeNumber' });
      break;
    }
    case 'duration': {
      const units: readonly string[] = durationUnits;
      const { coarsestGranularity, finestGranularity, durationMin, durationMax } = draft;
      if (
        coarsestGranularity !== null &&
        finestGranularity !== null &&
        units.indexOf(finestGranularity) < units.indexOf(coarsestGranularity)
      )
        problems.push({ setting: 'finestGranularity', key: 'valueConstraint.errors.granularityOrder' });
      if (durationMin !== null && durationMax !== null) {
        let order: number | null;
        try {
          order = DurationPolicy.compare(durationMin, durationMax);
        } catch {
          // A literal the policy cannot read is the model's to report.
          order = 0;
        }
        if (order === null) problems.push({ setting: 'maxValue', key: 'valueConstraint.errors.durationIncomparable' });
        else if (order > 0) problems.push({ setting: 'maxValue', key: 'valueConstraint.errors.durationOrder' });
      }
      break;
    }
    default:
      break;
  }
  return problems;
}

/**
 * Where a refusal from the model library belongs and what to say about it, for a draft that passed
 * `ruleProblems`. The library names the rule it refused in its message, and that location chooses
 * the control. Its English text is never shown: a refusal at a known control has a message of the
 * designer's own, and any other has the general one.
 */
export function ruleFailure(draft: ValueConstraintDraft, error: unknown): RuleProblem {
  const text = error instanceof Error ? error.message : String(error);
  const rule = /_valueConstraints\/([A-Za-z]+)/.exec(text)?.[1];
  const bound =
    draft.family === 'duration' ? 'valueConstraint.errors.invalidRules' : 'valueConstraint.errors.numberType';
  switch (rule) {
    case 'regex':
      return { setting: 'regex', key: 'valueConstraint.errors.regex' };
    case 'minLength':
    case 'maxLength':
      return { setting: rule === 'minLength' ? 'minLength' : 'maxLength', key: 'valueConstraint.errors.wholeNumber' };
    case 'minValue':
    case 'maxValue':
      return { setting: rule === 'minValue' ? 'minValue' : 'maxValue', key: bound };
    case 'decimalPlace':
    case 'decimalPlaces':
      return { setting: 'decimalPlaces', key: 'valueConstraint.errors.numberType' };
    case 'numberType':
    case 'datatype':
      return { setting: draft.family === 'numeric' ? 'datatype' : 'rules', key: 'valueConstraint.errors.numberType' };
    default:
      return { setting: 'rules', key: 'valueConstraint.errors.invalidRules' };
  }
}

/** The tabs of the designer that hold controls a finding can concern. */
export type FindingTab = 'rules' | 'annotations' | 'metadata';

/** Where a finding is shown: the setting of the control it concerns and the tab that holds it. */
export interface FindingTarget {
  readonly setting: string;
  readonly tab: FindingTab;
}

/** The setting each rule key of `_valueConstraints` is edited by, per value constraint type. */
const RULE_SETTINGS: Readonly<Record<ValueConstraintFamilyId, Readonly<Record<string, string>>>> = {
  iri: { datatype: 'rules', values: 'controlledTerms', exclude: 'exclude', includeInactive: 'controlledTerms' },
  text: { datatype: 'rules', minLength: 'minLength', maxLength: 'maxLength', regex: 'regex' },
  numeric: {
    datatype: 'datatype',
    numberType: 'datatype',
    minValue: 'minValue',
    maxValue: 'maxValue',
    decimalPlaces: 'decimalPlaces',
    decimalPlace: 'decimalPlaces',
    unit: 'unit',
    unitOfMeasure: 'unit',
  },
  temporal: {
    datatype: 'temporalType',
    temporalType: 'temporalType',
    granularity: 'granularity',
    temporalGranularity: 'granularity',
    timezoneEnabled: 'timezoneEnabled',
  },
  duration: {
    datatype: 'rules',
    coarsestGranularity: 'coarsestGranularity',
    finestGranularity: 'finestGranularity',
    minValue: 'minValue',
    maxValue: 'maxValue',
  },
  boolean: { datatype: 'rules' },
};

type WireSlot =
  | { readonly kind: 'term'; readonly term: ControlledTermConfig }
  | { readonly kind: 'reference'; readonly reference: ValueConstraintReferenceDraft }
  | { readonly kind: 'intersection'; readonly group: IntersectionGroupDraft };

function wireSlotsOf(section: {
  readonly terms: readonly ControlledTermConfig[];
  readonly references: readonly ValueConstraintReferenceDraft[];
  readonly intersections: readonly IntersectionGroupDraft[];
  readonly order?: readonly EntryGroup[];
}): WireSlot[] {
  const groups: Record<EntryGroup, WireSlot[]> = {
    terms: section.terms.map((term) => ({ kind: 'term', term })),
    references: section.references.map((reference) => ({ kind: 'reference', reference })),
    intersections: section.intersections.map((group) => ({ kind: 'intersection', group })),
  };
  const used: Record<EntryGroup, number> = { terms: 0, references: 0, intersections: 0 };
  const slots: WireSlot[] = [];
  for (const group of section.order ?? []) {
    const slot = groups[group][used[group]++];
    if (slot) slots.push(slot);
  }
  return slots.concat(
    groups.terms.slice(used.terms),
    groups.references.slice(used.references),
    groups.intersections.slice(used.intersections),
  );
}

function locateCodedSlot(slot: WireSlot, rest: readonly string[], scope: 'values' | 'exclude'): FindingTarget | null {
  const setting = scope === 'exclude' ? 'exclude' : slot.kind === 'term' ? 'controlledTerms' : 'composition';
  if (rest.length === 0) return { setting, tab: 'rules' };
  if (slot.kind === 'term') {
    return rest.length === 1 &&
      slot.term.sourceType === 'ontology-branch' &&
      ['termMaxDepth', 'operator'].includes(rest[0]!)
      ? { setting, tab: 'rules' }
      : null;
  }
  if (slot.kind === 'reference') {
    return rest.length === 1 && ['id', 'version'].includes(rest[0]!) ? { setting, tab: 'rules' } : null;
  }
  if (rest[0] !== 'of') return null;
  if (rest.length === 1) return { setting, tab: 'rules' };
  if (!/^(0|[1-9][0-9]*)$/.test(rest[1]!)) return null;
  const operand = slot.group.of[Number(rest[1])];
  if (!operand) return null;
  if (rest.length === 2) return { setting, tab: 'rules' };
  if (rest.length === 3) {
    if (operand.kind === 'reference' && ['id', 'version'].includes(rest[2]!)) return { setting, tab: 'rules' };
    if (
      operand.kind === 'term' &&
      operand.term.sourceType === 'ontology-branch' &&
      ['termMaxDepth', 'operator'].includes(rest[2]!)
    )
      return { setting, tab: 'rules' };
  }
  return null;
}

/**
 * The control a host's finding concerns, from the JSON Pointer it gives into the artifact, such as
 * `/schema:identifier`, `/_annotations/<property IRI>` or `/_valueConstraints/minValue`. Null for a
 * location the draft has no control for, which a host's finding is then shown without.
 */
export function locateFinding(location: string, draft: ValueConstraintDraft): FindingTarget | null {
  if (typeof location !== 'string' || !location.startsWith('/')) return null;
  const path = location
    .slice(1)
    .split('/')
    .map((segment) => segment.replace(/~1/g, '/').replace(/~0/g, '~'));
  const [head, next, last] = path;
  switch (head) {
    case 'schema:name':
      return path.length === 1 ? { setting: 'name', tab: 'rules' } : null;
    case 'schema:description':
      return path.length === 1 ? { setting: 'description', tab: 'rules' } : null;
    case 'schema:identifier':
      return path.length === 1 ? { setting: 'schemaIdentifier', tab: 'metadata' } : null;
    case '@context':
      if (path.length !== 2) return null;
      if (next === '@language') return { setting: 'language', tab: 'metadata' };
      // The term that nests the annotations is written from them, so the list as a whole answers for it.
      return next === '_annotations' ? { setting: 'annotations', tab: 'annotations' } : null;
    case '_annotations': {
      if (next === undefined) return { setting: 'annotations', tab: 'annotations' };
      const index = draft.annotations.findIndex((row) => row.name === next);
      if (index < 0 || path.length > 3 || (last !== undefined && last !== '@value' && last !== '@id')) return null;
      const control = last === '@value' || last === '@id' ? 'value' : 'name';
      return { setting: `annotation-${index}-${control}`, tab: 'annotations' };
    }
    case '_valueConstraints': {
      if (next === undefined) return { setting: 'rules', tab: 'rules' };
      if (path.length > 2) {
        if (
          draft.family !== 'iri' ||
          (next !== 'values' && next !== 'exclude') ||
          !last ||
          !/^(0|[1-9][0-9]*)$/.test(last)
        )
          return null;
        const slots =
          next === 'values'
            ? wireSlotsOf({
                terms: draft.controlledTermSet.constraints,
                references: draft.references,
                intersections: draft.intersections,
                order: draft.valueOrder,
              })
            : wireSlotsOf(draft.exclude);
        const slot = slots[Number(last)];
        return slot ? locateCodedSlot(slot, path.slice(3), next) : null;
      }
      if (next === 'timezoneEnabled' && (draft.datatype === 'xsd:date' || draft.granularity === 'day')) return null;
      const settings = RULE_SETTINGS[draft.family];
      const setting = Object.hasOwn(settings, next) ? settings[next] : undefined;
      return setting ? { setting, tab: 'rules' } : null;
    }
    default:
      return null;
  }
}

/**
 * A draft's content as text, for telling whether it changed. A number JSON cannot hold, such as
 * the NaN of a cleared depth or length, is written as its name rather than refused, so an invalid
 * draft is still compared rather than throwing.
 */
export function draftFingerprint(draft: ValueConstraintDraft): string {
  return JSON.stringify(draft, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isFinite(value) ? `#${String(value)}` : value,
  );
}

export function defaultDatatypeForFamily(family: ValueConstraintFamilyId): string {
  switch (family) {
    case 'iri':
      return 'iri';
    case 'text':
      return 'xsd:string';
    case 'numeric':
      return 'xsd:decimal';
    case 'temporal':
      return 'xsd:date';
    case 'duration':
      return 'xsd:duration';
    case 'boolean':
      return 'xsd:boolean';
  }
}

export function defaultGranularityForTemporal(datatype: string): TemporalGranularity {
  return TemporalDefaultPolicy.defaultGranularityFor(datatype);
}

export function newValueConstraintDraft(family: ValueConstraintFamilyId = 'iri'): ValueConstraintDraft {
  const datatype = defaultDatatypeForFamily(family);
  return {
    id: null,
    name: '',
    description: '',
    version: '0.0.1',
    status: 'bibo:draft',
    previousVersion: null,
    derivedFrom: null,
    createdOn: null,
    createdBy: null,
    lastUpdatedOn: null,
    modifiedBy: null,
    schemaIdentifier: '',
    preferredLabel: null,
    alternateLabels: null,
    language: '',
    annotations: [],
    family,
    datatype,
    minLength: null,
    maxLength: null,
    regex: '',
    minValue: '',
    maxValue: '',
    decimalPlaces: null,
    unit: '',
    granularity: defaultGranularityForTemporal(datatype),
    timezoneEnabled: datatype === 'xsd:date' ? null : false,
    coarsestGranularity: null,
    finestGranularity: null,
    durationMin: null,
    durationMax: null,
    controlledTermSet: { constraints: [], actions: [] },
    references: [],
    intersections: [],
    exclude: emptyExclude(),
    valueOrder: [],
  };
}

export function resetDraftRulesForFamily(
  draft: ValueConstraintDraft,
  family: ValueConstraintFamilyId,
): ValueConstraintDraft {
  const fresh = newValueConstraintDraft(family);
  return {
    ...draft,
    family: fresh.family,
    datatype: fresh.datatype,
    minLength: fresh.minLength,
    maxLength: fresh.maxLength,
    regex: fresh.regex,
    minValue: fresh.minValue,
    maxValue: fresh.maxValue,
    decimalPlaces: fresh.decimalPlaces,
    unit: fresh.unit,
    granularity: fresh.granularity,
    timezoneEnabled: fresh.timezoneEnabled,
    coarsestGranularity: fresh.coarsestGranularity,
    finestGranularity: fresh.finestGranularity,
    durationMin: fresh.durationMin,
    durationMax: fresh.durationMax,
    controlledTermSet: fresh.controlledTermSet,
    valueOrder: fresh.valueOrder,
    references: fresh.references,
    intersections: fresh.intersections,
    exclude: fresh.exclude,
  };
}

/** Whether the draft composes: a reference, an intersection group or anything excluded. */
export function draftComposes(draft: ValueConstraintDraft): boolean {
  return draft.references.length > 0 || draft.intersections.length > 0 || draftExcludes(draft);
}

/** Whether the draft's top-level `exclude` list holds anything. */
export function draftExcludes(draft: ValueConstraintDraft): boolean {
  const { terms, references, intersections } = draft.exclude;
  return terms.length > 0 || references.length > 0 || intersections.length > 0;
}

/** Whether the draft's `values` list would hold anything. */
export function draftHasValues(draft: ValueConstraintDraft): boolean {
  return (
    draft.controlledTermSet.constraints.length > 0 || draft.references.length > 0 || draft.intersections.length > 0
  );
}

/** The canonical key of one exact revision. */
export function referenceKey(reference: { id: string; version: string }): string {
  return `${reference.id}@${reference.version}`;
}

/**
 * Why a reference cannot be stated, as a translation key, or null when it can. The identifier must
 * name a value constraint and the version must be an exact scalar version, never `latest`.
 */
export function referenceError(reference: { id: string; version: string }, selfId: string | null): string | null {
  const id = reference.id.trim();
  const version = reference.version.trim();
  try {
    if (CedarValueConstraintId.forValue(id, 'id').isNull()) return 'valueConstraint.composition.errors.invalidId';
  } catch {
    return 'valueConstraint.composition.errors.invalidId';
  }
  if (selfId !== null && sameIri(id, selfId)) return 'valueConstraint.composition.errors.selfReference';
  if (version === 'latest') return 'valueConstraint.composition.errors.invalidVersion';
  try {
    ValueConstraintReference.of(id, version);
  } catch {
    return 'valueConstraint.composition.errors.invalidVersion';
  }
  return null;
}

/**
 * Why the draft's composition cannot be built, as a translation key, or null when it can. Every
 * intersection group needs at least two operands, and no reference may name the draft itself.
 */
export function compositionError(draft: ValueConstraintDraft): string | null {
  if (draft.family !== 'iri') return null;
  const groups = [...draft.intersections, ...draft.exclude.intersections];
  if (groups.some((group) => group.of.length < MINIMUM_INTERSECTION_OPERANDS)) {
    return 'valueConstraint.composition.errors.intersectionOperands';
  }
  const references = [
    ...draft.references,
    ...draft.exclude.references,
    ...groups.flatMap((group) =>
      group.of.flatMap((operand) => (operand.kind === 'reference' ? [operand.reference] : [])),
    ),
  ];
  for (const reference of references) {
    const error = referenceError(reference, draft.id);
    if (error) return error;
  }
  return null;
}

/**
 * A draft whose ontology rows carry per-ontology `exclusions` with each excluded IRI moved to the
 * top-level `exclude` list as a class. A standalone value constraint states exclusions there alone.
 */
export function liftOntologyExclusions(draft: ValueConstraintDraft): ValueConstraintDraft {
  if (!draft.controlledTermSet.constraints.some((row) => row.sourceType === 'ontology' && row.exclusions?.length))
    return draft;
  // The server checks membership in the named source and release. The same term IRI
  // in another source is a different exclusion, even when the acronyms match.
  const keyOf = (row: ControlledTermConfig) => JSON.stringify([constraintIdentity(row), row.iri]);
  const known = new Set(draft.exclude.terms.map(keyOf));
  const lifted: ClassConstraint[] = [];
  const constraints = draft.controlledTermSet.constraints.map((config) => {
    if (config.sourceType !== 'ontology' || !config.exclusions?.length) return config;
    for (const iri of config.exclusions) {
      const term: ClassConstraint = {
        sourceType: 'ontology-term',
        sourceId: iri,
        sourceName: iri,
        label: iri,
        ontologyId: config.ontologyId,
        source: config.ontologyId,
        ...(config.sourceSystem ? { sourceSystem: config.sourceSystem } : {}),
        ...(config.iri ? { iri: config.iri } : {}),
        ...(config.version ? { version: { ...config.version } } : {}),
        termType: 'OntologyClass',
      };
      const key = keyOf(term);
      if (known.has(key)) continue;
      known.add(key);
      lifted.push(term);
    }
    const rest = { ...config };
    delete rest.exclusions;
    return rest;
  });
  return {
    ...draft,
    controlledTermSet: { ...draft.controlledTermSet, constraints },
    exclude: {
      ...draft.exclude,
      terms: [...draft.exclude.terms, ...lifted],
    },
  };
}

export function draftHasRules(draft: ValueConstraintDraft): boolean {
  switch (draft.family) {
    case 'iri':
      return (
        draft.controlledTermSet.constraints.length > 0 ||
        draft.controlledTermSet.includeInactive === true ||
        draftComposes(draft)
      );
    case 'text':
      // A pattern of spaces alone is still a pattern, and is kept as written.
      return draft.minLength !== null || draft.maxLength !== null || draft.regex !== '';
    case 'numeric':
      return (
        draft.datatype !== 'xsd:decimal' ||
        draft.minValue.trim() !== '' ||
        draft.maxValue.trim() !== '' ||
        draft.decimalPlaces !== null ||
        draft.unit.trim() !== ''
      );
    case 'temporal':
      return draft.datatype !== 'xsd:date' || draft.granularity !== 'day' || draft.timezoneEnabled === true;
    case 'duration':
      return (
        draft.coarsestGranularity !== null ||
        draft.finestGranularity !== null ||
        draft.durationMin !== null ||
        draft.durationMax !== null
      );
    case 'boolean':
      return false;
  }
}

function versionRefOf(entry: {
  version?: { id: string; effectiveDate: string | null; declaredVersion: string | null } | null;
}) {
  const version = entry.version;
  if (!version) return undefined;
  return {
    id: version.id,
    ...(version.effectiveDate ? { effectiveDate: version.effectiveDate } : {}),
    ...(version.declaredVersion ? { declaredVersion: version.declaredVersion } : {}),
  };
}

type ControlledTermOntology = ValueConstraintRules['ontologies'][number];
type ControlledTermBranch = ValueConstraintRules['branches'][number];
type ControlledTermClass = ValueConstraintRules['classes'][number];
type FlatCodedEntry = ControlledTermOntology | ControlledTermBranch | ControlledTermClass;

// The library exports the entry types but not their classes, so an entry is told by its class name.
const isOntology = (entry: ValueConstraintCodedEntry): entry is ControlledTermOntology =>
  entry.className === 'ControlledTermOntology';
const isBranch = (entry: ValueConstraintCodedEntry): entry is ControlledTermBranch =>
  entry.className === 'ControlledTermBranch';
const isClass = (entry: ValueConstraintCodedEntry): entry is ControlledTermClass =>
  entry.className === 'ControlledTermClass';

/** The picker's row for one class, branch or ontology entry. */
function flatEntryToConfig(entry: FlatCodedEntry): ControlledTermConfig {
  const iri = entry.iri?.getValue();
  const version = versionRefOf(entry);
  const common = {
    ...(iri ? { iri } : {}),
    ...(entry.sourceSystem ? { sourceSystem: entry.sourceSystem } : {}),
    ...(version ? { version } : {}),
    ...(entry.links ? { links: { ...entry.links } } : {}),
  };
  if (isOntology(entry)) {
    // The service address a stored entry states, kept as it is. A new entry states none.
    const uri = entry.uri?.getValue();
    return {
      sourceType: 'ontology',
      ...common,
      ontologyId: entry.acronym ?? '',
      ...(entry.name ? { ontologyName: entry.name } : {}),
      ...(uri ? { uri } : {}),
      numTerms: entry.numTerms,
    };
  }
  if (isBranch(entry)) {
    return {
      sourceType: 'ontology-branch',
      ...common,
      branchRootId: entry.uri.getValue() ?? '',
      ...(entry.name ? { branchRootName: entry.name } : {}),
      ...(entry.acronym ? { sourceId: entry.acronym } : {}),
      ...(entry.source ? { source: entry.source } : {}),
      searchDepth: entry.maxDepth ?? 0,
      ...(entry.operator ? { operator: entry.operator } : {}),
    };
  }
  const sourceName = entry.prefLabel ?? entry.label;
  return {
    sourceType: 'ontology-term',
    ...common,
    sourceId: entry.uri.getValue() ?? '',
    ...(sourceName ? { sourceName } : {}),
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.source ? { source: entry.source, ontologyId: entry.source } : {}),
    termType: (entry.type.getJsonValue() as 'OntologyClass' | 'Value') ?? 'OntologyClass',
  };
}

function isFlatEntry(entry: ValueConstraintCodedEntry): entry is FlatCodedEntry {
  return isOntology(entry) || isBranch(entry) || isClass(entry);
}

function referenceToDraft(entry: ValueConstraintCodedReference): ValueConstraintReferenceDraft {
  return { id: entry.id, version: entry.version };
}

function intersectionToDraft(entry: ValueConstraintCodedIntersection): IntersectionGroupDraft {
  return {
    of: entry.of.map((operand): IntersectionOperandDraft =>
      operand instanceof ValueConstraintCodedReference
        ? { kind: 'reference', reference: referenceToDraft(operand) }
        : { kind: 'term', term: flatEntryToConfig(operand) },
    ),
  };
}

/** One coded list read into the groups the designer edits: flat rows, references and intersections. */
function codedEntriesToDraft(entries: ReadonlyArray<ValueConstraintCodedEntry>): ExcludeDraft {
  const result = emptyExclude();
  const order: EntryGroup[] = [];
  for (const entry of entries) {
    if (isFlatEntry(entry)) {
      result.terms.push(flatEntryToConfig(entry));
      order.push('terms');
    } else if (entry instanceof ValueConstraintCodedReference) {
      result.references.push(referenceToDraft(entry));
      order.push('references');
    } else {
      result.intersections.push(intersectionToDraft(entry));
      order.push('intersections');
    }
  }
  // Only interleaved sections need extra order information.
  if (
    order.some(
      (group, index) =>
        group !==
        (index < result.terms.length
          ? 'terms'
          : index < result.terms.length + result.references.length
            ? 'references'
            : 'intersections'),
    )
  )
    result.order = order;
  return result;
}

/** The model entry for one picker row, or null for a row a standalone value constraint cannot state. */
function flatConfigToEntry(config: ControlledTermConfig): FlatCodedEntry | null {
  const version = config.version
    ? new ControlledTermVersion(
        config.version.id,
        config.version.effectiveDate ?? null,
        config.version.declaredVersion ?? null,
      )
    : null;

  switch (config.sourceType) {
    case 'ontology': {
      if (!config.ontologyId) return null;
      const ontology = new ControlledTermOntologyBuilder()
        .withVersion(version)
        .withLinks(config.links ?? null)
        .withIri(config.iri ? new Iri(config.iri) : null)
        .withSourceSystem(config.sourceSystem ?? null)
        .withNumTerms(config.numTerms ?? null)
        .withAcronym(config.ontologyId)
        .withName(config.ontologyName ?? '');
      // A lookup reads the source system and acronym. Only a stored entry's own address is written back;
      // none is derived from the acronym.
      if (config.uri) ontology.withUri(new Iri(config.uri));
      return ontology.build();
    }
    case 'ontology-branch':
      if (!config.branchRootId) return null;
      return new ControlledTermBranchBuilder()
        .withVersion(version)
        .withLinks(config.links ?? null)
        .withIri(config.iri ? new Iri(config.iri) : null)
        .withSourceSystem(config.sourceSystem ?? null)
        .withUri(new Iri(config.branchRootId))
        .withSource(config.source ?? config.ontologyName ?? config.sourceId ?? '')
        .withAcronym(config.sourceId ?? '')
        .withName(config.branchRootName ?? '')
        .withMaxDepth(config.searchDepth ?? 0)
        .withOperator(config.operator ?? null)
        .build();
    case 'ontology-term':
      if (!config.sourceId) return null;
      return new ControlledTermClassBuilder()
        .withVersion(version)
        .withLinks(config.links ?? null)
        .withIri(config.iri ? new Iri(config.iri) : null)
        .withSourceSystem(config.sourceSystem ?? null)
        .withUri(new Iri(config.sourceId))
        .withSource(config.source ?? config.ontologyId ?? '')
        .withType(BioportalTermType.forJsonValue(config.termType ?? 'OntologyClass'))
        .withLabel(config.label ?? config.sourceName ?? '')
        .withPrefLabel(config.sourceName ?? '')
        .build();
    default:
      return null;
  }
}

function referenceToEntry(reference: ValueConstraintReferenceDraft): ValueConstraintCodedReference {
  return new ValueConstraintCodedReference(reference.id.trim(), reference.version.trim());
}

function intersectionToEntry(group: IntersectionGroupDraft): ValueConstraintCodedIntersection {
  const of = group.of.flatMap((operand): ValueConstraintAtomicCodedEntry[] => {
    if (operand.kind === 'reference') return [referenceToEntry(operand.reference)];
    const entry = flatConfigToEntry(operand.term);
    return entry ? [entry] : [];
  });
  return new ValueConstraintCodedIntersection(of);
}

/**
 * Refill the original positions from the edited sections. Skip removed entries and
 * append any additional ones in section order. Flat terms never sort by subtype.
 */
function draftToCodedEntries({
  terms,
  references,
  intersections,
  order = [],
}: ExcludeDraft): ValueConstraintCodedEntry[] {
  const groups = {
    terms: terms.flatMap((config) => {
      const entry = flatConfigToEntry(config);
      return entry ? [entry] : [];
    }),
    references: references.map(referenceToEntry),
    intersections: intersections.map(intersectionToEntry),
  };
  const used = { terms: 0, references: 0, intersections: 0 };
  const result: ValueConstraintCodedEntry[] = [];
  for (const group of order) {
    const entry = groups[group][used[group]++];
    if (entry) result.push(entry);
  }
  return result.concat(
    groups.terms.slice(used.terms),
    groups.references.slice(used.references),
    groups.intersections.slice(used.intersections),
  );
}

const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * The JSON Pointer of every reference in a document's coded rules that names the document itself, in
 * whichever spelling the model's readers hold equal to its own.
 */
function selfReferencePaths(rules: unknown, selfId: unknown, base: string): string[] {
  if (!isJsonObject(rules) || typeof selfId !== 'string') return [];
  const isSelf = (entry: unknown): boolean =>
    isJsonObject(entry) &&
    entry['type'] === 'reference' &&
    typeof entry['id'] === 'string' &&
    sameIri(entry['id'], selfId);
  const paths: string[] = [];
  for (const list of ['values', 'exclude']) {
    const entries = rules[list];
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry: unknown, index) => {
      if (isSelf(entry)) paths.push(`${base}/${list}/${index}`);
      if (!isJsonObject(entry) || !Array.isArray(entry['of'])) return;
      entry['of'].forEach((operand: unknown, position) => {
        if (isSelf(operand)) paths.push(`${base}/${list}/${index}/of/${position}`);
      });
    });
  }
  return paths;
}

/** A value constraint as the model reads it, with the identifier it states and its references to itself. */
interface ReadValueConstraint {
  vc: ValueConstraint;
  id: string | null;
  selfReferences: string[];
}

/**
 * Read a document with `read`. The model's readers refuse a value constraint that refers to itself,
 * which would leave its author nothing to correct. Such a document is read without its identifier, and
 * the references are returned for the designer to report. The document's own identifier is checked here
 * instead, as the reader checks it.
 */
function readReportingSelfReferences(
  source: JsonNode,
  idKey: '@id' | 'id',
  selfReferences: string[],
  read: (node: JsonNode) => ValueConstraint,
): ReadValueConstraint {
  if (selfReferences.length === 0) {
    const vc = read(source);
    return { vc, id: vc.at_id.getValue(), selfReferences };
  }
  const { [idKey]: id, ...unidentified } = source;
  CedarValueConstraintId.forValue(id as string, idKey);
  return { vc: read(unidentified), id: id as string, selfReferences };
}

function readJsonModel(source: JsonNode): ReadValueConstraint {
  const paths = isJsonObject(source)
    ? selfReferencePaths(source['_valueConstraints'], source['@id'], '/_valueConstraints')
    : [];
  return readReportingSelfReferences(
    source,
    '@id',
    paths,
    (node) => JsonValueConstraintReader.getStrict().readFromObject(node).valueConstraint,
  );
}

function readYamlModel(source: string): ReadValueConstraint {
  const document = YamlSourcePolicy.parse(source) as JsonNode;
  const paths = isJsonObject(document) ? selfReferencePaths(document, document['id'], '') : [];
  return readReportingSelfReferences(
    document,
    'id',
    paths,
    (node) => YamlValueConstraintReader.getStrict().readFromObject(node).valueConstraint,
  );
}

function parseValueConstraintModel(source: object | string): ReadValueConstraint {
  if (typeof source !== 'string') return readJsonModel(source as JsonNode);
  return source.trimStart().startsWith('{') ? readJsonModel(JsonSourcePolicy.parse(source)) : readYamlModel(source);
}

function annotationsOf(vc: ValueConstraint): ValueConstraintAnnotation[] {
  const annotations: ValueConstraintAnnotation[] = [];
  if (vc.annotations) {
    for (const name of vc.annotations.getAnnotationNames()) {
      const entry = vc.annotations.get(name);
      if (entry instanceof AnnotationAtId) {
        annotations.push({ name, kind: 'iri', value: entry.getAtId() ?? '' });
      } else if (entry instanceof AnnotationAtValue) {
        annotations.push({ name, kind: 'literal', value: entry.getAtValue() ?? '' });
      }
    }
  }
  return annotations;
}

export function readValueConstraint(source: object | string): ValueConstraintDraft {
  const { vc, id } = parseValueConstraintModel(source);
  const rules = vc.rules;
  const dt = rules.datatype;
  const family = dt.family;
  const annotations = annotationsOf(vc);
  const statusVal = vc.bibo_status.getJsonValue();
  const status = statusVal === 'bibo:published' ? 'bibo:published' : statusVal === 'bibo:draft' ? 'bibo:draft' : null;
  const datatype = dt.getValue();
  const durRules = dt.isDuration() ? rules.durationRules() : null;
  const granularity = (rules.granularity as TemporalGranularity | null) ?? defaultGranularityForTemporal(datatype);

  return {
    id,
    name: vc.schema_name ?? '',
    description: vc.schema_description ?? '',
    version: vc.pav_version.getValue(),
    status,
    previousVersion: vc.pav_previousVersion.getValue(),
    derivedFrom: vc.pav_derivedFrom.getValue(),
    createdOn: vc.pav_createdOn.getValue(),
    createdBy: vc.pav_createdBy.getValue(),
    lastUpdatedOn: vc.pav_lastUpdatedOn.getValue(),
    modifiedBy: vc.oslc_modifiedBy.getValue(),
    schemaIdentifier: vc.schema_identifier ?? '',
    preferredLabel: vc.skos_prefLabel ?? null,
    alternateLabels: vc.skos_altLabel ? [...vc.skos_altLabel] : null,
    language: vc.language.getValue() ?? '',
    annotations,
    family,
    datatype,
    minLength: rules.minLength,
    maxLength: rules.maxLength,
    regex: rules.regex ?? '',
    minValue: rules.minValue !== null ? String(rules.minValue) : '',
    maxValue: rules.maxValue !== null ? String(rules.maxValue) : '',
    decimalPlaces: rules.decimalPlaces,
    unit: rules.unit ?? '',
    granularity,
    timezoneEnabled: dt.isTemporal() ? rules.timezoneEnabled : null,
    coarsestGranularity: durRules?.coarsestGranularity ?? null,
    finestGranularity: durRules?.finestGranularity ?? null,
    durationMin: durRules?.minValue ?? null,
    durationMax: durRules?.maxValue ?? null,
    ...codedDraftOf(rules),
  };
}

function codedDraftOf(
  rules: ValueConstraintRules,
): Pick<ValueConstraintDraft, 'controlledTermSet' | 'references' | 'intersections' | 'exclude' | 'valueOrder'> {
  if (!rules.datatype.isIri()) {
    return {
      controlledTermSet: { constraints: [], actions: [] },
      references: [],
      intersections: [],
      exclude: emptyExclude(),
      valueOrder: [],
    };
  }
  const values = codedEntriesToDraft(rules.values);
  return {
    controlledTermSet: {
      constraints: values.terms,
      actions: [],
      ...(rules.includeInactive ? { includeInactive: true } : {}),
    },
    valueOrder: values.order ?? [],
    references: values.references,
    intersections: values.intersections,
    exclude: codedEntriesToDraft(rules.exclude),
  };
}

export function buildValueConstraint(draft: ValueConstraintDraft): ValueConstraint {
  const builder = ValueConstraintBuilder.create()
    .withAtId(draft.id)
    .withSchemaName(draft.name.trim())
    .withSchemaDescription(draft.description)
    .withSchemaVersion(SchemaVersion.EXTENDED)
    .withCreatedOn(draft.createdOn)
    .withCreatedBy(draft.createdBy)
    .withLastUpdatedOn(draft.lastUpdatedOn)
    .withModifiedBy(draft.modifiedBy)
    .withDerivedFrom(draft.derivedFrom)
    .withPreviousVersion(draft.previousVersion)
    .withSchemaIdentifier(draft.schemaIdentifier.trim() || null)
    .withLanguage(draft.language.trim() || null)
    .withDatatype(draft.datatype);

  if (draft.preferredLabel !== null) builder.withPreferredLabel(draft.preferredLabel);
  if (draft.alternateLabels !== null) builder.withAlternateLabels(draft.alternateLabels);

  builder.withVersion(draft.version || '0.0.1');
  if (draft.status) builder.withStatus(draft.status);

  if (draft.annotations.length > 0) {
    const err = annotationError(draft.annotations);
    if (err) throw new Error(err);
    const annotations = ModelDrafts.create(() => new Annotations());
    for (const entry of draft.annotations) {
      annotations.add(
        entry.kind === 'iri'
          ? new AnnotationAtId(entry.name, entry.value)
          : new AnnotationAtValue(entry.name, entry.value),
      );
    }
    builder.withAnnotations(annotations);
  }

  switch (draft.family) {
    case 'text':
      builder.withMinLength(draft.minLength);
      builder.withMaxLength(draft.maxLength);
      builder.withRegex(draft.regex !== '' ? draft.regex : null);
      break;
    case 'numeric':
      builder.withMinValue(draft.minValue.trim() ? draft.minValue.trim() : null);
      builder.withMaxValue(draft.maxValue.trim() ? draft.maxValue.trim() : null);
      builder.withDecimalPlaces(draft.decimalPlaces);
      builder.withUnit(draft.unit.trim() ? draft.unit.trim() : null);
      break;
    case 'temporal':
      builder.withGranularity(draft.granularity);
      builder.withTimezoneEnabled(
        draft.datatype === 'xsd:date' || draft.granularity === 'day' ? null : Boolean(draft.timezoneEnabled),
      );
      break;
    case 'duration':
      builder.withCoarsestGranularity(draft.coarsestGranularity);
      builder.withFinestGranularity(draft.finestGranularity);
      builder.withMinValue(draft.durationMin);
      builder.withMaxValue(draft.durationMax);
      break;
    case 'iri': {
      const error = compositionError(draft);
      if (error) throw new Error(error);
      const lifted = liftOntologyExclusions(draft);
      for (const entry of draftToCodedEntries({
        terms: lifted.controlledTermSet.constraints,
        references: lifted.references,
        intersections: lifted.intersections,
        order: lifted.valueOrder,
      })) {
        builder.addValue(entry);
      }
      builder.withExclude(draftToCodedEntries(lifted.exclude));
      builder.withIncludeInactive(draft.controlledTermSet.includeInactive === true);
      break;
    }
    case 'boolean':
      break;
  }

  return builder.build();
}

export function valueConstraintToJson(draft: ValueConstraintDraft): CevcdJsonObject {
  const model = buildValueConstraint(draft);
  return JsonSourcePolicy.clone(
    CedarWriters.json().getStrict().getValueConstraintWriter().getAsJsonNode(model),
  ) as CevcdJsonObject;
}

/**
 * Serializes only the coded-rule slice of an IRI draft so unrelated metadata or annotation errors
 * never block or trigger re-serialization for the expansion preview.
 */
export function codedRulesArtifact(draft: ValueConstraintDraft): CevcdJsonObject {
  return valueConstraintToJson({
    ...newValueConstraintDraft('iri'),
    id: draft.id,
    name: '-',
    controlledTermSet: draft.controlledTermSet,
    references: draft.references,
    intersections: draft.intersections,
    exclude: draft.exclude,
    valueOrder: draft.valueOrder,
  });
}

export function valueConstraintToYaml(draft: ValueConstraintDraft): string {
  const model = buildValueConstraint(draft);
  return CedarWriters.yaml().getStrict().getValueConstraintWriter().getAsYamlString(model, false);
}

/** The JSON Pointer of one annotation in an artifact. */
const annotationPointer = (name: string): string => `/_annotations/${name.replace(/~/g, '~0').replace(/\//g, '~1')}`;

/** A finding about an artifact's annotations, stated by the message its translation key identifies. */
function annotationFinding(
  key: string,
  category: CevcdArtifactFinding['category'],
  path: string,
): CevcdArtifactFinding {
  const code = key.slice('annotations.'.length) as keyof typeof en.annotations;
  return { code, category, path, message: en.annotations[code] };
}

export function validateValueConstraintArtifact(artifact: CevcdJsonObject): CevcdArtifactVerdict {
  const stored: unknown = isJsonObject(artifact) ? artifact['_annotations'] : undefined;
  const names = isJsonObject(stored) ? Object.keys(stored) : [];
  // Keep the pointer even for malformed annotations that the reader cannot represent.
  const malformed: CevcdArtifactFinding[] = [];
  if (stored !== undefined) {
    // The model reports a bad key before any problems with that key's value.
    const reportedKeys = new Set<string>();
    for (const [[name, member], message] of Annotations.jsonErrors(stored)) {
      const path = name === undefined ? '/_annotations' : annotationPointer(name) + (member ? '/' + member : '');
      if (name !== undefined && !reportedKeys.has(name) && !IdentifierPolicy.isValidAnnotationKey(name)) {
        reportedKeys.add(name);
        malformed.push(
          annotationFinding(
            TextPolicy.isBlank(name) ? 'annotations.nameRequired' : 'annotations.nameIri',
            'structural',
            path,
          ),
        );
      } else {
        malformed.push({ code: 'invalidAnnotation', category: 'structural', path, message });
      }
    }
  }
  const context: unknown = artifact['@context'];
  if (names.length && (!isJsonObject(context) || context['_annotations'] !== '@nest'))
    malformed.push(annotationFinding('annotations.contextNest', 'structural', '/@context/_annotations'));
  if (malformed.length)
    return { findings: malformed, structurallyValid: false, canSave: false, valid: false, isValid: false };
  try {
    const { vc, selfReferences } = readJsonModel(artifact as JsonNode);
    ValueConstraintRules.assertValid(vc.rules);
    const findings: CevcdArtifactVerdict['findings'] = [];
    if (!vc.schema_name || TextPolicy.isBlank(vc.schema_name)) {
      findings.push({
        code: 'missingName',
        category: 'completeness',
        path: '/schema:name',
        message: en.valueConstraint.errors.nameRequired,
      });
    }
    for (const path of selfReferences) {
      findings.push({
        code: 'selfReference',
        category: 'constraint',
        path,
        message: en.valueConstraint.composition.errors.selfReference,
      });
    }
    const annotations = annotationsOf(vc);
    for (const problem of annotationProblems(annotations)) {
      const row = annotations[problem.index]!;
      const suffix = problem.control === 'name' ? '' : row.kind === 'iri' ? '/@id' : '/@value';
      const malformed = problem.key === 'annotations.nameIri' || problem.key === 'annotations.valueIri';
      findings.push(
        annotationFinding(problem.key, malformed ? 'constraint' : 'completeness', annotationPointer(row.name) + suffix),
      );
    }
    if (findings.length) return { findings, structurallyValid: true, canSave: false, valid: false, isValid: false };
    return {
      findings: [],
      structurallyValid: true,
      canSave: true,
      valid: true,
      isValid: true,
    };
  } catch (error: unknown) {
    return {
      findings: [
        {
          code: 'invalidValueConstraint',
          category: 'structural',
          path: '',
          message: error instanceof Error ? error.message : String(error),
        },
      ],
      structurallyValid: false,
      canSave: false,
      valid: false,
      isValid: false,
    };
  }
}
