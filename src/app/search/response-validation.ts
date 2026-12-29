import { readConstraintLinks } from 'cedar-model-typescript-library/policy';
import { validIri } from './constraint-validation';
import {
  Hierarchy,
  PropertyDetail,
  PropertyHierarchy,
  PropertyHit,
  PropertySummary,
  SearchKind,
  SearchResponse,
  TAB_ORDER,
  VersionInfo,
} from './search-types';

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string';
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const absentOr = (value: unknown, kind: 'string' | 'boolean') => value === undefined || typeof value === kind;
/**
 * A release as a source block names one. The server leaves out what it does not have rather than
 * sending null, so a label is text wherever it is present; the picker shows each of them.
 */
const release = (value: unknown): boolean =>
  object(value) &&
  absentOr(value['id'], 'string') &&
  absentOr(value['effectiveDate'], 'string') &&
  absentOr(value['declaredVersion'], 'string') &&
  absentOr(value['superseded'], 'boolean');
/** Each entry of a release history names the snapshot it pins to. */
const versionEntry = (value: unknown): boolean => release(value) && text((value as RecordValue)['id']);
/**
 * Links as the model library reads them: an optional landing page and icon, each an HTTP(S) URL. The
 * server writes them only for providers it knows, so anything else is a misbehaving server's, and
 * the library would throw on it when the author picks the term.
 */
const links = (value: unknown): boolean => {
  if (value === undefined) return true;
  try {
    readConstraintLinks(value);
    return true;
  } catch {
    return false;
  }
};
/**
 * The terms around another term: its ancestors, parents, children and examples. An address here only
 * has to be text. Vocabularies publish some that are no identifier, such as
 * ".../template-vocabulary/Respiratory System", and one of them in the path of one term refused the
 * whole answer to "asthma". The picker shows such a term and refuses to record it.
 */
const refs = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  for (let i = 0; i < value.length; i++) {
    const ref = value[i];
    if (
      !object(ref) ||
      !text(ref['termIri']) ||
      (ref['termLabel'] !== undefined && !text(ref['termLabel'])) ||
      !links(ref['links'])
    )
      return false;
  }
  return true;
};

function iriChecker(): (value: unknown) => boolean {
  const seen = new Map<string, boolean>();
  return (value: unknown): boolean => {
    if (typeof value !== 'string') return false;
    const hit = seen.get(value);
    if (hit !== undefined) return hit;
    const valid = validIri(value);
    if (seen.size < 4096) seen.set(value, valid);
    return valid;
  };
}

/**
 * The search answer as the picker reads it, or null when it cannot be used.
 *
 * A result kind the picker does not know is left out rather than refused. A server that adds a kind
 * still answers the kinds the picker shows, and refusing the whole answer would turn every search
 * into an error. A known kind that is malformed still refuses the answer. A term whose own address
 * is text but no identifier is left out, since it cannot be recorded and the others can.
 */
export function readSearchResponse(value: unknown): SearchResponse | null {
  if (!object(value) || !object(value['results'])) return null;
  const rawResults = value['results'];
  const results: RecordValue = {};
  for (const kind of TAB_ORDER) {
    if (Object.hasOwn(rawResults, kind)) {
      results[kind] = withPage(withRecordableTerms(rawResults[kind], kind));
    }
  }
  const response = { ...value, results };
  return validSearchResponse(response) ? response : null;
}

/**
 * A kind's block without the terms no constraint could name, saying how many it was sent. The
 * picker reads a page shorter than its size as the last one, so it needs the number received.
 */
function withRecordableTerms(block: unknown, kind: SearchKind): unknown {
  if (kind === 'ontology' || !object(block) || !Array.isArray(block['collection'])) return block;
  const address = kind === 'class' || kind === 'property' ? 'termIri' : 'termBaseIri';
  const received = block['collection'];
  const collection = received.filter((hit) => !object(hit) || !text(hit[address]) || validIri(hit[address]));
  return collection.length === received.length ? block : { ...block, collection, receivedCount: received.length };
}

/**
 * A kind's block with its one-based `page` and its `pageSize` worked out from the limit and offset
 * it was served at. The server states a page by `request` and `currentOffset` alone.
 */
function withPage(block: unknown): unknown {
  if (!object(block)) return block;
  const request = block['request'];
  if (!object(request)) return block;
  const limit = request['limit'];
  const offset = block['currentOffset'] ?? request['offset'];
  if (typeof limit !== 'number' || typeof offset !== 'number' || !count(limit) || limit < 1 || !count(offset)) {
    return block;
  }
  return { ...block, page: Math.floor(offset / limit) + 1, pageSize: limit };
}

/** Reject unusable envelopes at the transport boundary, before computed views consume them. */
export function validSearchResponse(value: unknown): value is SearchResponse {
  if (!object(value) || !text(value['query']) || !Array.isArray(value['sources']) || !object(value['results']))
    return false;
  const checkIri = iriChecker();
  const sources = value['sources'];
  for (let i = 0; i < sources.length; i++) {
    const source = sources[i];
    if (
      !object(source) ||
      !text(source['sourceAcronym']) ||
      !text(source['sourceSystem']) ||
      (source['mode'] === 'unversioned' && source['sourceSystem'] !== 'bioportal-current') ||
      (source['sourceSystem'] === 'bioportal-current' &&
        source['served'] === 'local' &&
        (source['mode'] !== 'unversioned' ||
          source['pinnable'] !== false ||
          source['version'] !== undefined ||
          source['versions'] !== undefined ||
          !['GAZ', 'HHEARVS'].includes(source['sourceAcronym']))) ||
      // A name is shown beside the acronym and matched against the query as text.
      !absentOr(source['sourceName'], 'string') ||
      !links(source['links']) ||
      (source['version'] !== undefined && !release(source['version'])) ||
      (source['versions'] !== undefined &&
        (!Array.isArray(source['versions']) || !source['versions'].every(versionEntry)))
    )
      return false;
  }
  const results = value['results'];
  for (const kind in results) {
    if (!Object.hasOwn(results, kind)) continue;
    const result = results[kind];
    if (result === undefined) continue;
    if (
      !TAB_ORDER.includes(kind as SearchKind) ||
      !object(result) ||
      !count(result['totalCount']) ||
      !Array.isArray(result['collection'])
    )
      return false;
    const collection = result['collection'];
    for (let i = 0; i < collection.length; i++) {
      const hit = collection[i];
      if (
        !object(hit) ||
        hit['type'] !== kind ||
        !text(hit['sourceAcronym']) ||
        !text(hit['sourceSystem']) ||
        !links(hit['links'])
      )
        return false;
      if (
        !refs(hit['path']) ||
        !refs(hit['parents']) ||
        !refs(hit['examples']) ||
        !refs(hit['matchedTerms']) ||
        !absentOr(hit['imported'], 'boolean')
      )
        return false;
      for (const key of ['matchedLabels', 'names']) {
        const labels = hit[key];
        if (
          labels !== undefined &&
          (!Array.isArray(labels) ||
            !labels.every(
              (label) =>
                object(label) &&
                text(label['label']) &&
                (label['language'] === undefined || typeof label['language'] === 'string'),
            ))
        )
          return false;
      }
      if (kind === 'ontology') continue;
      if (kind === 'class' || kind === 'property') {
        if (
          !checkIri(hit['termIri']) ||
          !text(hit['termLabel']) ||
          (kind === 'property' &&
            (!text(hit['versionId']) || !['object', 'datatype', 'annotation'].includes(hit['propertyKind'] as string)))
        )
          return false;
        continue;
      }
      if (
        !checkIri(hit['termBaseIri']) ||
        (kind === 'valueSet'
          ? hit['termBaseLabel'] !== undefined && !text(hit['termBaseLabel'])
          : !text(hit['termBaseLabel']))
      )
        return false;
    }
  }
  return true;
}

export function validHierarchy(value: unknown, acronym: string, iri: string): value is Hierarchy {
  return (
    object(value) &&
    value['sourceAcronym'] === acronym &&
    value['termIri'] === iri &&
    text(value['termLabel']) &&
    count(value['totalCount']) &&
    links(value['links']) &&
    refs(value['path']) &&
    refs(value['children'])
  );
}

/** Reads a validated hierarchy response into the picker's internal model. */
export function readHierarchy(value: unknown, acronym: string, iri: string): Hierarchy | null {
  if (!validHierarchy(value, acronym, iri)) return null;
  const raw = value as unknown as RecordValue;
  return {
    ...(raw as unknown as Hierarchy),
    childCount: raw['totalCount'] as number,
    ...(typeof raw['currentOffset'] === 'number' ? { offset: raw['currentOffset'] } : {}),
  };
}

/**
 * The property answers, as the property routes serve them. The server writes a missing release
 * label or literal language as null, so those are text or null; everything the detail shows or
 * follows is held to its type.
 */
const propertyKind = (value: unknown) => value === 'object' || value === 'datatype' || value === 'annotation';
const textOrNull = (value: unknown) => value === undefined || value === null || text(value);
const property = (value: unknown): value is RecordValue =>
  object(value) &&
  text(value['iri']) &&
  propertyKind(value['kind']) &&
  text(value['label']) &&
  typeof value['obsolete'] === 'boolean';
const summary = (value: unknown): value is PropertySummary =>
  property(value) && typeof value['hasChildren'] === 'boolean';
const detail = (value: unknown): value is PropertyDetail =>
  property(value) &&
  Array.isArray(value['parents']) &&
  value['parents'].every(text) &&
  Array.isArray(value['literals']) &&
  value['literals'].every(
    (literal) => object(literal) && text(literal['predicate']) && textOrNull(literal['lang']) && text(literal['value']),
  );

/** A page of a property search, with each property and the release it was found in. */
export interface PropertySearchAnswer {
  readonly totalCount: number;
  readonly currentOffset?: number;
  readonly request?: { readonly limit?: number; readonly offset?: number };
  readonly items: readonly {
    sourceAcronym: string;
    sourceName?: string | null;
    versionId: string;
    property: PropertySummary;
  }[];
}
export function validPropertySearch(value: unknown): value is PropertySearchAnswer {
  if (!object(value) || !count(value['totalCount']) || !Array.isArray(value['items'])) return false;
  const request = value['request'];
  return (
    (value['currentOffset'] === undefined || count(value['currentOffset'])) &&
    (request === undefined ||
      (object(request) &&
        (request['limit'] === undefined || count(request['limit'])) &&
        (request['offset'] === undefined || count(request['offset'])))) &&
    value['items'].every(
      (item) =>
        object(item) &&
        text(item['sourceAcronym']) &&
        (item['sourceName'] === null || absentOr(item['sourceName'], 'string')) &&
        text(item['versionId']) &&
        summary(item['property']),
    )
  );
}

/** Where a property sits: about the property it was asked for, in the source it was asked of. */
export function validPropertyHierarchy(value: unknown, hit: PropertyHit): value is PropertyHierarchy {
  if (!object(value) || !object(value['selected'])) return false;
  const selected = value['selected'];
  return (
    selected['sourceAcronym'] === hit.sourceAcronym &&
    text(selected['versionId']) &&
    detail(selected['property']) &&
    selected['property'].iri === hit.termIri &&
    Array.isArray(value['ancestors']) &&
    value['ancestors'].every(detail) &&
    Array.isArray(value['children']) &&
    value['children'].every(summary) &&
    count(value['currentOffset'])
  );
}

/** Reads a validated property hierarchy response into the picker's internal model. */
export function readPropertyHierarchy(value: unknown, hit: PropertyHit): PropertyHierarchy | null {
  if (!validPropertyHierarchy(value, hit)) return null;
  const raw = value as unknown as RecordValue;
  return {
    ...(raw as unknown as PropertyHierarchy),
    offset: raw['currentOffset'] as number,
  };
}

/**
 * A source's releases with whether each holds properties, or null when the answer cannot be used. A
 * label the server wrote as null is left out, as a search answer leaves it out.
 */
export function readPropertyVersions(value: unknown): (VersionInfo & { propertiesAvailable: boolean })[] | null {
  if (
    !Array.isArray(value) ||
    !value.every(
      (version) =>
        object(version) &&
        text(version['id']) &&
        textOrNull(version['declaredVersion']) &&
        textOrNull(version['effectiveDate']) &&
        typeof version['propertiesAvailable'] === 'boolean',
    )
  )
    return null;
  return (value as RecordValue[]).map((version) => ({
    id: version['id'] as string,
    ...(text(version['declaredVersion']) ? { declaredVersion: version['declaredVersion'] } : {}),
    ...(text(version['effectiveDate']) ? { effectiveDate: version['effectiveDate'] } : {}),
    propertiesAvailable: version['propertiesAvailable'] as boolean,
  }));
}
