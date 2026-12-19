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
  IdentifierPolicy,
  Iri,
  JsonNode,
  JsonSourcePolicy,
  JsonValueConstraintReader,
  ModelDrafts,
  NumberType,
  SchemaExtensions,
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
  YamlValueConstraintReader,
} from 'cedar-model-typescript-library';
import en from '../../../assets/i18n/en.json';
import type { CevcdArtifactVerdict, CevcdJsonObject } from '../../cevcd-public-api';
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
 * name is what the author saw when choosing it. The artifact does not store it, so a reloaded
 * reference shows its identifier.
 */
export interface ValueConstraintReferenceDraft {
  id: string;
  version: string;
  name?: string;
}

/** One operand of an intersection group: a term, branch or ontology, or a referenced revision. */
export type IntersectionOperandDraft =
  { kind: 'term'; term: ControlledTermConfig } | { kind: 'reference'; reference: ValueConstraintReferenceDraft };

/** A group admitting only the terms every one of its operands admits. It needs at least two. */
export interface IntersectionGroupDraft {
  of: IntersectionOperandDraft[];
}

/** The entries of the top-level `exclude` list, grouped as the designer edits them. */
export interface ExcludeDraft {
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
  /** The flat class, branch and ontology entries of `values`, and whether inactive terms are admitted. */
  controlledTermSet: ControlledTermSet;
  /** The `reference` entries of `values`. */
  references: ValueConstraintReferenceDraft[];
  /** The one-level `intersection` entries of `values`. */
  intersections: IntersectionGroupDraft[];
  /** The top-level `exclude` list. */
  exclude: ExcludeDraft;
  prefixes: Record<string, string>;
}

const BIOPORTAL_ONTOLOGY_BASE = 'https://data.bioontology.org/ontologies/';

function ontologyUri(acronym: string): string {
  return /^https?:\/\//.test(acronym) ? acronym : `${BIOPORTAL_ONTOLOGY_BASE}${acronym}`;
}

export function annotationError(rows: readonly ValueConstraintAnnotation[]): string | null {
  const names = new Set<string>();
  for (const row of rows) {
    if (TextPolicy.isBlank(row.name)) return 'annotations.nameRequired';
    if (names.has(row.name)) return 'annotations.nameUnique';
    names.add(row.name);
    if (TextPolicy.isBlank(row.value)) return 'annotations.valueRequired';
    if (row.kind === 'iri' && !IdentifierPolicy.isValidAuthoringIri(row.value)) return 'annotations.valueIri';
  }
  return null;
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
    references: [],
    intersections: [],
    exclude: emptyExclude(),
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
  if (selfId !== null && id === selfId) return 'valueConstraint.composition.errors.selfReference';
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
  const lifted: ClassConstraint[] = [];
  const constraints = draft.controlledTermSet.constraints.map((config) => {
    if (config.sourceType !== 'ontology' || !config.exclusions?.length) return config;
    for (const iri of config.exclusions) {
      lifted.push({
        sourceType: 'ontology-term',
        sourceId: iri,
        sourceName: iri,
        label: iri,
        ontologyId: config.ontologyId,
        source: config.ontologyId,
        ...(config.sourceSystem ? { sourceSystem: config.sourceSystem } : {}),
        termType: 'OntologyClass',
      });
    }
    const rest = { ...config };
    delete rest.exclusions;
    return rest;
  });
  if (lifted.length === 0) return draft;
  const known = new Set(
    draft.exclude.terms.flatMap((term) => (term.sourceType === 'ontology-term' ? [term.sourceId] : [])),
  );
  return {
    ...draft,
    controlledTermSet: { ...draft.controlledTermSet, constraints },
    exclude: {
      ...draft.exclude,
      terms: [...draft.exclude.terms, ...lifted.filter((term) => !known.has(term.sourceId))],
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
      return draft.minLength !== null || draft.maxLength !== null || draft.regex.trim() !== '';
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
    const uri = entry.uri.getValue();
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
  // Ontologies, then branches, then classes, as the picker's table has always listed them.
  const flat = entries.filter(isFlatEntry);
  const terms = [...flat.filter(isOntology), ...flat.filter(isBranch), ...flat.filter(isClass)].map(flatEntryToConfig);
  return {
    terms,
    references: entries
      .filter((entry): entry is ValueConstraintCodedReference => entry instanceof ValueConstraintCodedReference)
      .map(referenceToDraft),
    intersections: entries
      .filter((entry): entry is ValueConstraintCodedIntersection => entry instanceof ValueConstraintCodedIntersection)
      .map(intersectionToDraft),
  };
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
    case 'ontology':
      if (!config.ontologyId) return null;
      return new ControlledTermOntologyBuilder()
        .withVersion(version)
        .withLinks(config.links ?? null)
        .withIri(config.iri ? new Iri(config.iri) : null)
        .withSourceSystem(config.sourceSystem ?? null)
        .withUri(new Iri(config.uri ?? ontologyUri(config.ontologyId)))
        .withNumTerms(config.numTerms ?? null)
        .withAcronym(config.ontologyId)
        .withName(config.ontologyName ?? '')
        .build();
    case 'ontology-branch':
      if (!config.branchRootId) return null;
      return new ControlledTermBranchBuilder()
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

/** One coded list as model entries: flat rows, then references, then intersections. */
function draftToCodedEntries(
  terms: readonly ControlledTermConfig[],
  references: readonly ValueConstraintReferenceDraft[],
  intersections: readonly IntersectionGroupDraft[],
): ValueConstraintCodedEntry[] {
  return [
    ...terms.flatMap((config) => {
      const entry = flatConfigToEntry(config);
      return entry ? [entry] : [];
    }),
    ...references.map(referenceToEntry),
    ...intersections.map(intersectionToEntry),
  ];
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
    ...codedDraftOf(rules),
    prefixes: { ...vc.extensions.prefixes },
  };
}

function codedDraftOf(
  rules: ValueConstraintRules,
): Pick<ValueConstraintDraft, 'controlledTermSet' | 'references' | 'intersections' | 'exclude'> {
  if (!rules.datatype.isIri()) {
    return {
      controlledTermSet: { constraints: [], actions: [] },
      references: [],
      intersections: [],
      exclude: emptyExclude(),
    };
  }
  const values = codedEntriesToDraft(rules.values);
  return {
    controlledTermSet: {
      constraints: values.terms,
      actions: [],
      ...(rules.includeInactive ? { includeInactive: true } : {}),
    },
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
      builder.withRegex(draft.regex.trim() ? draft.regex : null);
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
      for (const entry of draftToCodedEntries(
        lifted.controlledTermSet.constraints,
        lifted.references,
        lifted.intersections,
      )) {
        builder.addValue(entry);
      }
      builder.withExclude(
        draftToCodedEntries(lifted.exclude.terms, lifted.exclude.references, lifted.exclude.intersections),
      );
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
