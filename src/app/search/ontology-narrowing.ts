import { isOntologyHit, type OntologyHit, type SearchResponse, type SourceBlock } from './search-types';
import { sourceKey } from './source-key';
import type { TerminologyClient } from './terminology-client';
import { searchKey } from './text-match';

/** How many ontologies the narrowing panel asks for at a time. */
export const NARROWING_PAGE = 200;

/**
 * The most ranking pages the narrowing panel reads: 10,000 ontologies, some nine times as many as
 * BioPortal holds, so the bound stops a server that never ends the list and nothing else.
 */
export const MAX_CANDIDATE_PAGES = 50;

/** Maximum concurrent candidate ranking requests after page 1 establishes totalCount. */
const CANDIDATE_CONCURRENCY = 4;

/** Maximum entries kept in each within-session hierarchy cache before evicting the oldest. */
export const MAX_CACHED_TREES = 200;

export function sameSourceBlock(a: SourceBlock, b: SourceBlock): boolean {
  return (
    a === b ||
    (a.served === b.served &&
      a.sourceName === b.sourceName &&
      a.sourceIri === b.sourceIri &&
      a.reason === b.reason &&
      a.links?.landingPage === b.links?.landingPage &&
      a.links?.icon === b.links?.icon &&
      a.authority === b.authority &&
      a.authorityLabel === b.authorityLabel &&
      a.versionCount === b.versionCount &&
      a.pinnable === b.pinnable &&
      a.version?.id === b.version?.id &&
      a.version?.effectiveDate === b.version?.effectiveDate &&
      a.version?.declaredVersion === b.version?.declaredVersion &&
      a.version?.superseded === b.version?.superseded &&
      (a.versions === b.versions ||
        (a.versions?.length === b.versions?.length &&
          (a.versions ?? []).every((version, index) => {
            const other = b.versions?.[index];
            return (
              version.id === other?.id &&
              version.effectiveDate === other?.effectiveDate &&
              version.declaredVersion === other?.declaredVersion &&
              version.superseded === other?.superseded
            );
          }))))
  );
}

/** Later pages and side queries name sources the first response did not, so blocks accumulate. */
export function mergeSources(
  current: readonly SourceBlock[],
  incoming: readonly SourceBlock[],
  existing?: ReadonlyMap<string, SourceBlock>,
): readonly SourceBlock[] {
  if (incoming.length === 0) return current;
  if (existing) {
    let dirty = false;
    for (const source of incoming) {
      const held = existing.get(sourceKey(source));
      if (!held || !sameSourceBlock(held, source)) {
        dirty = true;
        break;
      }
    }
    if (!dirty) return current;
  }
  const merged = new Map(current.map((source) => [sourceKey(source), source]));
  for (const source of incoming) {
    merged.set(sourceKey(source), source);
  }
  return [...merged.values()];
}

/** Inserts into a map copy, keeping its size within `limit` by dropping the oldest entry first. */
export function boundedSet<K, V>(
  map: ReadonlyMap<K, V>,
  key: K,
  value: V,
  limit = MAX_CACHED_TREES,
  onEvict?: (evicted: K) => void,
): Map<K, V> {
  const next = new Map(map);
  next.delete(key);
  next.set(key, value);
  while (next.size > limit) {
    const oldest = next.keys().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
    onEvict?.(oldest);
  }
  return next;
}

/**
 * Both ways of choosing a source need all pages, including small vocabularies beyond page one.
 */
export async function fetchOntologyPages(
  client: TerminologyClient,
  query: string,
  order: 'matches' | 'relevance',
  signal: AbortSignal,
  current: () => boolean,
): Promise<{ found: OntologyHit[]; named: Map<string, SourceBlock> } | undefined> {
  const found: OntologyHit[] = [];
  const named = new Map<string, SourceBlock>();
  const held = new Set<string>();
  const applyRankingPage = (response: SearchResponse): { readonly more: boolean; readonly total: number | null } => {
    const ranking = response.results.ontology;
    const batch = (ranking?.collection ?? []).filter(isOntologyHit);
    // An ontology is offered once, though a page that overlaps the last names it again.
    const added = batch.filter((hit) => !held.has(sourceKey(hit)));
    for (const hit of added) held.add(sourceKey(hit));
    found.push(...added);
    for (const source of response.sources) named.set(sourceKey(source), source);
    // A short page is the end of the list, which is the same test the results tabs use. So is a
    // page that adds nothing, or a list as long as the server says it is: a server that ignores
    // the page asked for would otherwise be asked for the next one without end.
    // A capped count is a floor rather than the length of the list, so only an exact one ends it.
    const whole = ranking !== undefined && ranking.countCapped === false && found.length >= ranking.totalCount;
    return {
      more: !(batch.length < NARROWING_PAGE || added.length === 0 || whole),
      total: ranking !== undefined && ranking.countCapped === false ? ranking.totalCount : null,
    };
  };

  const fetchPage = (page: number) =>
    client.search(
      {
        query,
        types: ['ontology'],
        ontologyOrder: order,
        page,
        pageSize: NARROWING_PAGE,
      },
      signal,
    );

  const first = await fetchPage(1);
  if (!current()) {
    return;
  }
  const { more, total } = applyRankingPage(first);
  if (more) {
    if (total !== null) {
      let lastPage = Math.min(MAX_CANDIDATE_PAGES, Math.ceil(total / NARROWING_PAGE));
      let keepGoing = true;
      let nextPage = 2;
      for (let start = 2; keepGoing && start <= lastPage; start += CANDIDATE_CONCURRENCY) {
        const end = Math.min(lastPage, start + CANDIDATE_CONCURRENCY - 1);
        const pending: Promise<SearchResponse>[] = [];
        for (let page = start; page <= end; page++) pending.push(fetchPage(page));
        const batchResponses = await Promise.all(pending);
        if (!current()) {
          return;
        }
        nextPage = end + 1;
        for (const response of batchResponses) {
          const applied = applyRankingPage(response);
          if (applied.total !== null) {
            lastPage = Math.min(MAX_CANDIDATE_PAGES, Math.max(lastPage, Math.ceil(applied.total / NARROWING_PAGE)));
          }
          if (!applied.more) {
            keepGoing = false;
            break;
          }
        }
      }
      // Page overlaps or concurrent index growth can leave further pages past the initial total estimate.
      for (let page = nextPage; keepGoing && page <= MAX_CANDIDATE_PAGES; page++) {
        const response = await fetchPage(page);
        if (!current()) {
          return;
        }
        if (!applyRankingPage(response).more) {
          break;
        }
      }
    } else {
      for (let page = 2; page <= MAX_CANDIDATE_PAGES; page++) {
        const response = await fetchPage(page);
        if (!current()) {
          return;
        }
        if (!applyRankingPage(response).more) {
          break;
        }
      }
    }
  }
  return { found, named };
}

/**
 * Filters and ranks ontology hits whose displayed name or acronym matches `query`.
 *
 * Prefers exact identities, then focused titles such as “Human Disease Ontology”. Within a tier,
 * prefers shorter names and preserves server order for ties.
 */
export function rankOntologyNameMatches(
  query: string,
  found: readonly OntologyHit[],
  named: ReadonlyMap<string, SourceBlock>,
  existingNames: ReadonlyMap<string, string>,
): { readonly matches: readonly OntologyHit[]; readonly names: Map<string, string> } {
  const wanted = searchKey(query);
  const names = new Map(existingNames);
  const matches = found.flatMap((hit) => {
    const key = sourceKey(hit);
    const name = named.get(key)?.sourceName ?? '';
    const title = searchKey(name);
    const acronym = searchKey(hit.sourceAcronym);
    if (!acronym.includes(wanted) && !title.includes(wanted)) return [];
    if (name) names.set(key, name);
    const words = ' ' + title + ' ';
    const tier =
      acronym === wanted
        ? 0
        : title === wanted
          ? 1
          : words.endsWith(' ' + wanted + ' ontology ')
            ? 2
            : acronym.startsWith(wanted)
              ? 3
              : words.includes(' ' + wanted + ' ')
                ? 4
                : 5;
    return [{ hit, tier, length: title.length || acronym.length }];
  });
  matches.sort((a, b) => a.tier - b.tier || a.length - b.length);
  return { matches: matches.map((item) => item.hit), names };
}
