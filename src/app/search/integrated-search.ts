import {
  isBranchOperator,
  type ControlledTermAction,
  type ControlledTermConfig,
  type ControlledTermSet,
  type ControlledTermVersionRef,
} from './constraint-set';
import { constraintAcronym, servedAcronym } from './constraint-presentation';
import { validIri } from './constraint-validation';
import type { ClassHit, SearchResponse, SourceBlock } from './search-types';
import { DEFAULT_SOURCE_SYSTEM, isUnversioned, sameSystem, sourceKey } from './source-key';

/**
 * Search within a field's constraints, as the terminology server's integrated search answers it.
 *
 * The route the metadata editor offers a field's values through. A picker choosing one term for a
 * field, such as its default, asks the same question, so an author is offered exactly what an
 * instance of the field may hold: the terms under each branch to its depth, each listed class, the
 * values of each value set and the terms of each ontology, at the release each constraint pins,
 * less the terms the field's actions remove. Searching the constraints' ontologies instead offered
 * all 1,569 DOID terms for "disease" to a field constrained to one of them, and refused the choice
 * only after it was made.
 *
 * This module is the wire boundary. The request spells its keys as the server's request model
 * spells them, and the answer is converted to the picker's hits on arrival; nothing past this file
 * sees either document.
 */
export const INTEGRATED_SEARCH_PATH = 'bioportal/integrated-search';

/** The constraints a term can be searched within. A property constraint holds no terms. */
export function searchableConstraints(set: ControlledTermSet | undefined): readonly ControlledTermConfig[] {
  if (set?.composed?.values?.length) {
    return composedAtomicConstraints(set.composed.values).filter((c) => wireConstraint(c) !== null);
  }
  return (set?.constraints ?? []).filter((c) => wireConstraint(c) !== null);
}

/** The request for one page of terms matching `query` within the set, stated as a limit and an offset. */
export function integratedSearchRequest(query: string, set: ControlledTermSet, limit: number, offset: number) {
  if (set.composed?.values?.length) {
    const valueConstraints = {
      ontologies: [] as object[],
      branches: [] as object[],
      classes: [] as object[],
      valueSets: [] as object[],
      actions: set.actions.filter((action) => action.action === 'delete').map(wireAction),
      values: set.composed.values,
      ...(set.composed.exclude?.length ? { exclude: set.composed.exclude } : {}),
      ...(set.includeInactive === true ? { includeInactive: true } : {}),
    };
    return { valueConstraints, inputText: query, limit, offset };
  }
  const valueConstraints = {
    ontologies: [] as object[],
    branches: [] as object[],
    classes: [] as object[],
    valueSets: [] as object[],
    // Only exclusions. A stored move is kept in the set and written back with it, but the server no
    // longer applies one, so it is not sent.
    actions: set.actions.filter((action) => action.action === 'delete').map(wireAction),
    // Stated only where it admits inactive terms: absent and false read the same to the server.
    ...(set.includeInactive === true ? { includeInactive: true } : {}),
  };
  for (const constraint of set.constraints) {
    const wire = wireConstraint(constraint);
    if (wire !== null) valueConstraints[wire.list].push(wire.entry);
  }
  return { valueConstraints, inputText: query, limit, offset };
}

/** Atomic sources referenced inside composed `values` (walking intersections and resolved references). */
function composedAtomicConstraints(entries: readonly Record<string, unknown>[]): ControlledTermConfig[] {
  const result: ControlledTermConfig[] = [];
  for (const entry of entries) {
    if (!object(entry)) continue;
    const type = entry['type'];
    if (type === 'intersection') {
      if (Array.isArray(entry['of']))
        result.push(...composedAtomicConstraints(entry['of'] as Record<string, unknown>[]));
      continue;
    }
    if (type === 'reference') {
      const resolved = entry['resolved'];
      if (object(resolved) && Array.isArray(resolved['values'])) {
        result.push(...composedAtomicConstraints(resolved['values'] as Record<string, unknown>[]));
      }
      continue;
    }
    const acronym = text(entry['sourceAcronym']) ? entry['sourceAcronym'] : '';
    const sourceName = text(entry['sourceName']) ? entry['sourceName'] : undefined;
    const sourceSystem = text(entry['sourceSystem']) ? entry['sourceSystem'] : undefined;
    const rawVersion = entry['version'];
    const version: ControlledTermVersionRef | undefined =
      object(rawVersion) && text(rawVersion['id'])
        ? {
            id: rawVersion['id'],
            ...(text(rawVersion['effectiveDate']) ? { effectiveDate: rawVersion['effectiveDate'] } : {}),
            ...(text(rawVersion['declaredVersion']) ? { declaredVersion: rawVersion['declaredVersion'] } : {}),
          }
        : undefined;
    const common = {
      ...(sourceSystem ? { sourceSystem } : {}),
      ...(version ? { version } : {}),
      ...(text(entry['sourceIri']) ? { iri: entry['sourceIri'] } : {}),
    };
    if (type === 'branch' && text(entry['termBaseIri']) && acronym) {
      result.push({
        sourceType: 'ontology-branch',
        branchRootId: entry['termBaseIri'],
        ...(text(entry['termBaseLabel']) ? { branchRootName: entry['termBaseLabel'] } : {}),
        sourceId: acronym,
        source: sourceName ?? acronym,
        ...(sourceName ? { ontologyName: sourceName } : {}),
        ...(typeof entry['termMaxDepth'] === 'number' ? { searchDepth: entry['termMaxDepth'] } : {}),
        ...(isBranchOperator(entry['operator']) ? { operator: entry['operator'] } : {}),
        ...common,
      });
    } else if (type === 'class' && text(entry['termIri']) && acronym) {
      result.push({
        sourceType: 'ontology-term',
        sourceId: entry['termIri'],
        ...(text(entry['termLabel']) ? { sourceName: entry['termLabel'], label: entry['termLabel'] } : {}),
        ontologyId: acronym,
        ...(sourceName ? { ontologyName: sourceName } : {}),
        termType: entry['termType'] === 'value' ? 'Value' : 'OntologyClass',
        ...common,
      });
    } else if (type === 'ontology' && acronym) {
      result.push({
        sourceType: 'ontology',
        ontologyId: acronym,
        ...(sourceName ? { ontologyName: sourceName } : {}),
        ...common,
      });
    } else if (type === 'valueSet' && text(entry['valueSetIri']) && acronym) {
      result.push({
        sourceType: 'value-set',
        sourceId: entry['valueSetIri'],
        ...(text(entry['valueSetLabel']) ? { sourceName: entry['valueSetLabel'] } : {}),
        ontologyId: acronym,
        ...(sourceName ? { ontologyName: sourceName } : {}),
        ...common,
      });
    }
  }
  return result;
}

type WireList = 'ontologies' | 'branches' | 'classes' | 'valueSets';

/**
 * One constraint as the server's request model takes it, or null where it cannot take it.
 *
 * Optional members are left out rather than sent empty: the server rejects a member it does not
 * know and checks the ones it requires, and an empty string is not an absent one.
 */
function wireConstraint(c: ControlledTermConfig): { list: WireList; entry: object } | null {
  const common = {
    ...(c.links ? { links: c.links } : {}),
    ...(c.iri ? { iri: c.iri } : {}),
    ...(c.sourceSystem ? { sourceSystem: c.sourceSystem } : {}),
    ...(c.version ? { version: wireVersion(c.version) } : {}),
  };
  switch (c.sourceType) {
    case 'ontology':
      return c.ontologyId
        ? {
            list: 'ontologies',
            entry: {
              acronym: c.ontologyId,
              ...(c.uri ? { uri: c.uri } : {}),
              ...(c.ontologyName ? { name: c.ontologyName } : {}),
              ...(typeof c.numTerms === 'number' ? { numTerms: c.numTerms } : {}),
              ...(c.exclusions?.length ? { exclusions: [...c.exclusions] } : {}),
              ...common,
            },
          }
        : null;
    case 'ontology-branch': {
      const acronym = constraintAcronym(c);
      return c.branchRootId && acronym
        ? {
            list: 'branches',
            entry: {
              uri: c.branchRootId,
              acronym,
              source: c.source || acronym,
              ...(c.branchRootName ? { name: c.branchRootName } : {}),
              ...(c.searchDepth !== undefined ? { maxDepth: c.searchDepth } : {}),
              ...(c.operator !== undefined ? { operator: c.operator } : {}),
              ...common,
            },
          }
        : null;
    }
    case 'ontology-term': {
      const source = constraintAcronym(c);
      return c.sourceId && source
        ? {
            list: 'classes',
            entry: {
              uri: c.sourceId,
              prefLabel: c.sourceName || c.label || c.sourceId,
              type: c.termType ?? 'OntologyClass',
              ...(c.label ? { label: c.label } : {}),
              source,
              ...common,
            },
          }
        : null;
    }
    case 'value-set':
      return c.sourceId && c.ontologyId
        ? {
            list: 'valueSets',
            entry: {
              uri: c.sourceId,
              vsCollection: c.ontologyId,
              ...(c.sourceName ? { name: c.sourceName } : {}),
              ...(typeof c.numTerms === 'number' ? { numTerms: c.numTerms } : {}),
              ...(c.exclusions?.length ? { exclusions: [...c.exclusions] } : {}),
              ...common,
            },
          }
        : null;
    case 'ontology-property':
      return null;
  }
}

function wireVersion(version: ControlledTermVersionRef) {
  return {
    id: version.id,
    ...(version.effectiveDate ? { effectiveDate: version.effectiveDate } : {}),
    ...(version.declaredVersion ? { declaredVersion: version.declaredVersion } : {}),
  };
}

function wireAction(action: ControlledTermAction) {
  return {
    action: action.action,
    termUri: action.termUri,
    type: action.type,
    source: action.source,
    ...(action.sourceUri ? { sourceUri: action.sourceUri } : {}),
  };
}

type Wire = Record<string, unknown>;
const object = (value: unknown): value is Wire => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/**
 * The answer as the picker's terms results, or null where it is not an answer at all.
 *
 * A term the picker cannot use is left out rather than failing the page: one term with an IRI no
 * identifier policy accepts is that term's defect, not the other forty's.
 */
export function integratedSearchResponse(
  body: unknown,
  query: string,
  set: ControlledTermSet,
  limit: number,
  offset: number,
): SearchResponse | null {
  if (!object(body) || !Array.isArray(body['collection'])) return null;
  const total = body['totalCount'];
  if (!count(total)) return null;
  const hits: ClassHit[] = [];
  const sources = new Map<string, SourceBlock>();
  for (const item of body['collection']) {
    if (!object(item)) continue;
    const hit = hitOf(item, set);
    if (hit === null) continue;
    hits.push(hit);
    const key = sourceKey(hit);
    const warning = isUnversioned(hit.sourceSystem) && text(item['warning']) ? item['warning'] : undefined;
    const existing = sources.get(key);
    if (!existing || (warning && !existing.warning)) sources.set(key, sourceOf(hit, set, warning));
  }
  // The server states the window it answered. The picker counts pages, so the window becomes one.
  const request = body['request'];
  const answeredLimit = object(request) && count(request['limit']) && request['limit'] > 0 ? request['limit'] : limit;
  const answeredOffset = count(body['currentOffset']) ? body['currentOffset'] : offset;
  const page = Math.floor(answeredOffset / answeredLimit) + 1;
  return {
    query,
    sources: [...sources.values()],
    results: {
      class: {
        totalCount: total,
        // Where the server reorders a field's sources it reads the first 1,000 results of each, and a
        // source that held more makes the count a floor. Read as exact, the tab claimed the field
        // offered exactly what had been read.
        countCapped: body['countCapped'] === true,
        page,
        pageSize: answeredLimit,
        collection: hits,
        receivedCount: body['collection'].length,
      },
    },
  };
}

/** A count as the server states one: a non-negative safe integer. */
function count(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

/**
 * The `@id` rather than `id`: for a term reached through a value constraint the server sends a short
 * identifier in `id`, and the full IRI only in `@id`.
 */
function hitOf(item: Wire, set: ControlledTermSet): ClassHit | null {
  const iri = item['@id'];
  const label = item['prefLabel'];
  const acronym = acronymOf(item['source']);
  if (!validIri(iri) || !text(label) || acronym === null) return null;
  const definition = item['definition'];
  const sourceSystem = hitSystem(item['sourceSystem'], acronym, set);
  if (sourceSystem === null) return null;
  return {
    type: 'class',
    sourceSystem,
    sourceAcronym: acronym,
    termIri: iri,
    termType: item['type'] === 'Value' ? 'value' : 'class',
    termLabel: label,
    obsolete: item['obsolete'] === true || item['inactive'] === true,
    hasChildren: false,
    descendantCount: 0,
    ...(text(definition) ? { definition } : {}),
  };
}

/** The server can return an acronym or an ontology IRI ending in that acronym. */
function acronymOf(source: unknown): string | null {
  if (!text(source)) return null;
  const acronym = servedAcronym(source);
  return acronym === '' ? null : acronym;
}

function constraintsFor(acronym: string, set: ControlledTermSet): readonly ControlledTermConfig[] {
  const list = set.composed?.values?.length ? composedAtomicConstraints(set.composed.values) : set.constraints;
  return list.filter((c) => servedAcronym(constraintAcronym(c)) === acronym);
}

/**
 * The system the server states for a term, whether or not a constraint names it. One field can hold
 * a pinned `bioportal` GAZ and the `bioportal-current` GAZ, so the acronym cannot tell them apart.
 * For older answers without a system, infer it only when the matching constraints agree.
 */
function hitSystem(stated: unknown, acronym: string, set: ControlledTermSet): string | null {
  if (text(stated) && stated.trim() !== '') return stated.trim();
  const matching = constraintsFor(acronym, set);
  const first = matching[0]?.sourceSystem || DEFAULT_SOURCE_SYSTEM;
  return matching.every((c) => sameSystem(first, c.sourceSystem)) ? first : null;
}

/**
 * The constraint that describes a hit's source, matched by system and acronym.
 *
 * The server can answer a floating BioPortal constraint from the current distribution. That
 * constraint then describes the source. A pinned one never does.
 */
function constraintFor(hit: ClassHit, set: ControlledTermSet): ControlledTermConfig | undefined {
  const named = constraintsFor(hit.sourceAcronym, set);
  return (
    named.find((c) => sameSystem(c.sourceSystem, hit.sourceSystem)) ??
    (isUnversioned(hit.sourceSystem)
      ? named.find((c) => !c.version && sameSystem(c.sourceSystem, DEFAULT_SOURCE_SYSTEM))
      : undefined)
  );
}

function sourceOf(hit: ClassHit, set: ControlledTermSet, warning?: string): SourceBlock {
  const name = constraintFor(hit, set)?.ontologyName;
  return {
    sourceSystem: hit.sourceSystem,
    sourceAcronym: hit.sourceAcronym,
    ...(name ? { sourceName: name } : {}),
    served: 'local',
    pinnable: false,
    ...(isUnversioned(hit.sourceSystem) ? { mode: 'unversioned' as const } : {}),
    ...(warning ? { warning } : {}),
  };
}
