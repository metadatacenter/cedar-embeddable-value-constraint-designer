import {
  AnnotationAtId,
  AnnotationAtValue,
  Annotations,
  BioportalTermType,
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
  SchemaExtensions,
  SchemaVersion,
  TemporalDefaultPolicy,
  TemporalGranularityUnit,
  TextPolicy,
  ValueConstraint,
  ValueConstraintBuilder,
  ValueConstraintFamily,
  ValueConstraintRules,
  YamlValueConstraintReader,
} from 'cedar-model-typescript-library';
import en from '../../../assets/i18n/en.json';
import type { CevcdArtifactVerdict, CevcdJsonObject } from '../../cevcd-public-api';
import type { ControlledTermConfig, ControlledTermSet } from '../../search/constraint-set';

export type ValueConstraintFamilyId = ValueConstraintFamily;
export type TemporalDatatype = 'xsd:date' | 'xsd:time' | 'xsd:dateTime';
export type TemporalGranularity = TemporalGranularityUnit;

export const NUMERIC_TYPES: readonly string[] = NumberType.values().map((type) => type.getValue()!);

export interface ValueConstraintAnnotation {
  name: string;
  kind: 'literal' | 'iri';
  value: string;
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
  controlledTermSet: ControlledTermSet;
  prefixes: Record<string, string>;
}

const BIOPORTAL_ONTOLOGY_BASE = 'https://data.bioontology.org/ontologies/';

function ontologyUri(acronym: string): string {
  return /^https?:\/\//.test(acronym) ? acronym : `${BIOPORTAL_ONTOLOGY_BASE}${acronym}`;
}

/** A problem with one annotation row: the row, counted from 0, the control at fault and the message key. */
export interface AnnotationProblem {
  readonly index: number;
  readonly control: 'name' | 'value';
  readonly key: string;
}

/** Every problem with the annotation rows, each at the row and control that holds it. */
export function annotationProblems(rows: readonly ValueConstraintAnnotation[]): AnnotationProblem[] {
  const problems: AnnotationProblem[] = [];
  const names = new Set<string>();
  rows.forEach((row, index) => {
    if (TextPolicy.isBlank(row.name)) problems.push({ index, control: 'name', key: 'annotations.nameRequired' });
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
  iri: { datatype: 'rules', values: 'controlledTerms', includeInactive: 'controlledTerms' },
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

/**
 * The control a host's finding concerns, from the JSON Pointer it gives into the artifact, such as
 * `/schema:identifier`, `/_annotations/<name>` or `/_valueConstraints/minValue`. Null for a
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
      return next === '@language' && path.length === 2 ? { setting: 'language', tab: 'metadata' } : null;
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
        if (next !== 'values' || !last || !/^(0|[1-9][0-9]*)$/.test(last)) return null;
        const entry = draft.controlledTermSet.constraints[Number(last)];
        if (!entry || path.length > 4) return null;
        if (
          path.length === 4 &&
          (entry.sourceType !== 'ontology-branch' || !['termMaxDepth', 'operator'].includes(path[3]!))
        )
          return null;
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
    prefixes: {},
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
  };
}

export function draftHasRules(draft: ValueConstraintDraft): boolean {
  switch (draft.family) {
    case 'iri':
      return draft.controlledTermSet.constraints.length > 0 || draft.controlledTermSet.includeInactive === true;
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

/**
 * The constraint set an IRI rule holds, in the order its `values` state them. The order is the
 * author's: a set read as classes then branches is written back as classes then branches, so a
 * clean draft writes the artifact it was given.
 */
function rulesToControlledTermSet(rules: ValueConstraintRules): ControlledTermSet {
  type Ontology = (typeof rules.ontologies)[number];
  type Branch = (typeof rules.branches)[number];
  type Class = (typeof rules.classes)[number];
  const common = (entry: Ontology | Branch | Class) => {
    const iri = entry.iri?.getValue();
    const version = versionRefOf(entry);
    return {
      ...(iri ? { iri } : {}),
      ...(entry.sourceSystem ? { sourceSystem: entry.sourceSystem } : {}),
      ...(version ? { version } : {}),
      ...(entry.links ? { links: { ...entry.links } } : {}),
    };
  };
  const ontology = (entry: Ontology): ControlledTermConfig => {
    const uri = entry.uri.getValue();
    return {
      sourceType: 'ontology',
      ...common(entry),
      ontologyId: entry.acronym ?? '',
      ...(entry.name ? { ontologyName: entry.name } : {}),
      ...(uri ? { uri } : {}),
      numTerms: entry.numTerms,
      ...(entry.exclusions.length ? { exclusions: [...entry.exclusions] } : {}),
    };
  };
  const branch = (entry: Branch): ControlledTermConfig => ({
    sourceType: 'ontology-branch',
    ...common(entry),
    branchRootId: entry.uri.getValue() ?? '',
    ...(entry.name ? { branchRootName: entry.name } : {}),
    ...(entry.acronym ? { sourceId: entry.acronym } : {}),
    ...(entry.source ? { source: entry.source } : {}),
    searchDepth: entry.maxDepth ?? 0,
    ...(entry.operator ? { operator: entry.operator } : {}),
  });
  const term = (entry: Class): ControlledTermConfig => {
    const sourceName = entry.prefLabel ?? entry.label;
    return {
      sourceType: 'ontology-term',
      ...common(entry),
      sourceId: entry.uri.getValue() ?? '',
      ...(sourceName ? { sourceName } : {}),
      ...(entry.label ? { label: entry.label } : {}),
      ...(entry.source ? { source: entry.source, ontologyId: entry.source } : {}),
      termType: (entry.type.getJsonValue() as 'OntologyClass' | 'Value') ?? 'OntologyClass',
    };
  };

  const constraints = rules.values.map((entry) => {
    if ('exclusions' in entry) return ontology(entry);
    if ('maxDepth' in entry) return branch(entry);
    return term(entry);
  });
  return { constraints, actions: [], ...(rules.includeInactive ? { includeInactive: true } : {}) };
}

function addControlledTermToBuilder(builder: ValueConstraintBuilder, config: ControlledTermConfig): void {
  const version = config.version
    ? new ControlledTermVersion(
        config.version.id,
        config.version.effectiveDate ?? null,
        config.version.declaredVersion ?? null,
      )
    : null;

  switch (config.sourceType) {
    case 'ontology':
      if (config.ontologyId) {
        builder.addOntology(
          new ControlledTermOntologyBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.uri ?? ontologyUri(config.ontologyId)))
            .withNumTerms(config.numTerms ?? null)
            .withAcronym(config.ontologyId)
            .withName(config.ontologyName ?? '')
            .withExclusions(config.exclusions ?? [])
            .build(),
        );
      }
      break;
    case 'ontology-branch':
      if (config.branchRootId) {
        builder.addBranch(
          new ControlledTermBranchBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.branchRootId))
            .withSource(config.source ?? config.sourceId ?? '')
            .withAcronym(config.sourceId ?? '')
            .withName(config.branchRootName ?? '')
            .withMaxDepth(config.searchDepth ?? 0)
            .withOperator(config.operator ?? null)
            .build(),
        );
      }
      break;
    case 'ontology-term':
      if (config.sourceId) {
        builder.addClass(
          new ControlledTermClassBuilder()
            .withVersion(version)
            .withLinks(config.links ?? null)
            .withIri(config.iri ? new Iri(config.iri) : null)
            .withSourceSystem(config.sourceSystem ?? null)
            .withUri(new Iri(config.sourceId))
            .withSource(config.source ?? config.ontologyId ?? '')
            .withType(BioportalTermType.forJsonValue(config.termType ?? 'OntologyClass'))
            .withLabel(config.label ?? config.sourceName ?? '')
            .withPrefLabel(config.sourceName ?? '')
            .build(),
        );
      }
      break;
    default:
      break;
  }
}

function parseValueConstraintModel(source: object | string): ValueConstraint {
  if (typeof source === 'string') {
    const trimmed = source.trimStart();
    if (trimmed.startsWith('{')) {
      return JsonValueConstraintReader.getStrict().readFromString(source).valueConstraint;
    }
    return YamlValueConstraintReader.getStrict().readFromString(source).valueConstraint;
  }
  return JsonValueConstraintReader.getStrict().readFromObject(source as JsonNode).valueConstraint;
}

export function readValueConstraint(source: object | string): ValueConstraintDraft {
  const vc = parseValueConstraintModel(source);
  const rules = vc.rules;
  const dt = rules.datatype;
  const family = dt.family;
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
  const statusVal = vc.bibo_status.getJsonValue();
  const status = statusVal === 'bibo:published' ? 'bibo:published' : statusVal === 'bibo:draft' ? 'bibo:draft' : null;
  const datatype = dt.getValue();
  const durRules = dt.isDuration() ? rules.durationRules() : null;
  const granularity = (rules.granularity as TemporalGranularity | null) ?? defaultGranularityForTemporal(datatype);

  return {
    id: vc.at_id.getValue(),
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
    controlledTermSet: dt.isIri() ? rulesToControlledTermSet(rules) : { constraints: [], actions: [] },
    prefixes: { ...vc.extensions.prefixes },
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

  builder.withVersion(draft.version || '0.0.1');
  if (draft.status) builder.withStatus(draft.status);

  if (Object.keys(draft.prefixes).length > 0) {
    const ext = ModelDrafts.create(() => new SchemaExtensions());
    for (const [k, v] of Object.entries(draft.prefixes)) {
      ext.prefixes[k] = v;
    }
    builder.withExtensions(ext);
  }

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
    case 'iri':
      for (const config of draft.controlledTermSet.constraints) {
        addControlledTermToBuilder(builder, config);
      }
      builder.withIncludeInactive(draft.controlledTermSet.includeInactive === true);
      break;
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

export function valueConstraintToYaml(draft: ValueConstraintDraft): string {
  const model = buildValueConstraint(draft);
  return CedarWriters.yaml().getStrict().getValueConstraintWriter().getAsYamlString(model, false);
}

export function validateValueConstraintArtifact(artifact: CevcdJsonObject): CevcdArtifactVerdict {
  try {
    const vc = JsonValueConstraintReader.getStrict().readFromObject(artifact as JsonNode).valueConstraint;
    if (!vc.schema_name || TextPolicy.isBlank(vc.schema_name)) {
      return {
        findings: [
          {
            code: 'missingName',
            category: 'completeness',
            path: '/schema:name',
            message: en.valueConstraint.errors.nameRequired,
          },
        ],
        structurallyValid: true,
        canSave: false,
        valid: false,
        isValid: false,
      };
    }
    ValueConstraintRules.assertValid(vc.rules);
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
