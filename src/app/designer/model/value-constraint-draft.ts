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

function rulesToControlledTermSet(rules: ValueConstraintRules): ControlledTermSet {
  const common = (
    entry: (typeof rules.ontologies)[number] | (typeof rules.branches)[number] | (typeof rules.classes)[number],
  ) => {
    const iri = entry.iri?.getValue();
    const version = versionRefOf(entry);
    return {
      ...(iri ? { iri } : {}),
      ...(entry.sourceSystem ? { sourceSystem: entry.sourceSystem } : {}),
      ...(version ? { version } : {}),
      ...(entry.links ? { links: { ...entry.links } } : {}),
    };
  };

  const constraints: ControlledTermConfig[] = [
    ...rules.ontologies.map((entry): ControlledTermConfig => {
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
    }),
    ...rules.branches.map((entry): ControlledTermConfig => ({
      sourceType: 'ontology-branch',
      ...common(entry),
      branchRootId: entry.uri.getValue() ?? '',
      ...(entry.name ? { branchRootName: entry.name } : {}),
      ...(entry.acronym ? { sourceId: entry.acronym } : {}),
      ...(entry.source ? { source: entry.source } : {}),
      searchDepth: entry.maxDepth ?? 0,
      ...(entry.operator ? { operator: entry.operator } : {}),
    })),
    ...rules.classes.map((entry): ControlledTermConfig => {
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
    }),
  ];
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
