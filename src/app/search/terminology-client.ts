import { Injectable } from '@angular/core';
import {
  Hierarchy,
  SearchQuery,
  SearchResponse,
  SearchSelection,
  SEARCH_KINDS,
  PropertyHit,
  PropertyHierarchy,
  VersionInfo,
} from './search-types';
import { Message, MessageError, messageOf, phrase } from '../i18n/localization';
import {
  readHierarchy,
  readPropertyHierarchy,
  readPropertyVersions,
  readSearchResponse,
  validPropertySearch,
} from './response-validation';
import type { ControlledTermSet } from './constraint-set';
import { validIri } from './constraint-validation';
import { serverBase } from './server-base';
import { DEFAULT_SOURCE_SYSTEM, SourceRef } from './source-key';
import { INTEGRATED_SEARCH_PATH, integratedSearchRequest, integratedSearchResponse } from './integrated-search';
import { fetchWhenAllowed } from './rate-limit';

/**
 * How long a request may take before the picker says the server did not answer. CED waits as long
 * for its own lookups against the same server.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

/** Short cap for fire-and-forget shadow telemetry so an unresponsive endpoint never lingers. */
const SELECTION_TIMEOUT_MS = 5_000;

/**
 * The server's response, or the reason none arrived. A request that never reached the server
 * rejects with the browser's own words, "Failed to fetch", which are English whatever the picker
 * speaks and say nothing an author can act on. A cancellation stays a cancellation.
 *
 * A server that accepts the connection and never answers would otherwise leave the spinner turning
 * until the browser gave up on the socket, so every request also ends at `REQUEST_TIMEOUT_MS`, and
 * says so in the author's language. The caller's own signal still cancels it as before.
 */
async function reachJson(input: string, init?: RequestInit): Promise<{ response: Response; body: unknown }> {
  const cancelled = init?.signal ?? undefined;
  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchWhenAllowed(
      input,
      { ...init, signal: cancelled ? AbortSignal.any([cancelled, deadline]) : deadline },
      REQUEST_TIMEOUT_MS,
    );
  } catch (error) {
    if (cancelled?.aborted) throw error;
    if (deadline.aborted) throw new MessageError(phrase('errors.timedOut', { seconds: REQUEST_TIMEOUT_MS / 1000 }));
    if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
    throw new MessageError(phrase('errors.unreachable'));
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (cancelled?.aborted) throw error;
    if (deadline.aborted) throw new MessageError(phrase('errors.timedOut', { seconds: REQUEST_TIMEOUT_MS / 1000 }));
    if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
    body = null;
  }
  return { response, body };
}

/**
 * The picker's one call to the terminology server.
 *
 * Framework-free apart from the decorator: no Angular types cross this boundary, so what it returns
 * can be tested without a DOM and the component holds no knowledge of HTTP.
 */
@Injectable()
export class TerminologyClient {
  /**
   * Where the terminology server's version-aware search lives, or null when unconfigured.
   *
   * Fails closed until a host sets `terminologyBaseUrl` (including `"/"` for a same-origin proxy),
   * matching CEE and CED so an unconfigured embed never sends requests to the host page's origin.
   */
  private endpoint: string | null = null;

  /** Point the client at a host-named terminology server, or clear it to fail closed. */
  setBaseUrl(baseUrl: string | null | undefined): void {
    const base = serverBase(baseUrl);
    this.endpoint = base ? `${base}search` : null;
  }

  private requireEndpoint(): string {
    if (this.endpoint === null) {
      throw new MessageError(phrase('errors.terminologyNotConfigured'));
    }
    return this.endpoint;
  }

  /**
   * Runs a search, or reports why the server would not.
   *
   * A refusal is not an error to swallow. "Needs at least two characters" and "no local store" are
   * answers the author has to see, and are the difference between a search that found nothing and
   * one that never ran.
   */
  async search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
    const types = query.types ?? SEARCH_KINDS.filter((type) => type !== 'property');
    if (types.includes('property')) {
      const ordinary = types.filter((type) => type !== 'property');
      const [classes, properties] = await Promise.all([
        ordinary.length
          ? this.search({ ...query, types: ordinary }, signal)
          : Promise.resolve({ query: query.query, sources: [], results: {} } as SearchResponse),
        this.searchProperties(query, signal).catch((error: unknown): SearchResponse => {
          if (!ordinary.length || signal?.aborted) throw error;
          return {
            query: query.query,
            sources: [],
            results: {},
            errors: {
              property: messageOf(error, phrase('errors.propertySearchFailed')),
            },
          };
        }),
      ]);
      return {
        query: query.query,
        sources: classes.sources,
        ...(properties.errors === undefined ? {} : { errors: properties.errors }),
        results: {
          ...classes.results,
          ...(properties.results.property === undefined ? {} : { property: properties.results.property }),
        },
      };
    }
    if (!types.length) return { query: query.query, sources: [], results: {} };
    const { response, body } = await reachJson(this.requireEndpoint(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: query.query,
        types: query.types,
        sources: query.sources,
        lang: query.lang,
        includeVersions: query.includeVersions,
        ontologyOrder: query.ontologyOrder,
        ...pagingOf(query, SEARCH_DEFAULT_LIMIT),
      }),
      signal: signal ?? null,
    });
    if (!response.ok) {
      throw new MessageError(refusalMessage(body) ?? phrase('errors.serverAnswered', { status: response.status }));
    }
    const answer = readSearchResponse(body);
    if (answer === null) throw new MessageError(phrase('errors.invalidResponse'));
    return answer;
  }

  /**
   * One page of terms matching the text within a field's constraints.
   *
   * Terms only: a field's value is a term, so a search within its constraints answers on the terms
   * results and nothing else. See `integrated-search.ts` for why it is a different route.
   */
  async searchWithin(query: SearchQuery, within: ControlledTermSet, signal?: AbortSignal): Promise<SearchResponse> {
    const limit = query.pageSize ?? SEARCH_DEFAULT_LIMIT;
    const offset = ((query.page ?? 1) - 1) * limit;
    const { response, body } = await reachJson(this.requireEndpoint().replace(/search$/, INTEGRATED_SEARCH_PATH), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(integratedSearchRequest(query.query, within, limit, offset)),
      signal: signal ?? null,
    });
    if (!response.ok) {
      throw new MessageError(refusalMessage(body) ?? phrase('errors.serverAnswered', { status: response.status }));
    }
    const answer = integratedSearchResponse(body, query.query, within, limit, offset);
    if (answer === null) throw new MessageError(phrase('errors.invalidResponse'));
    return answer;
  }

  private propertyEndpoint(): string {
    return this.requireEndpoint().replace(/search$/, 'properties');
  }

  /**
   * A property route's answer, read by `read`. An answer that was not JSON reads as null, and `read`
   * refuses it with any other answer it cannot use, so the detail never takes a malformed one apart.
   */
  private async propertyRequest<T>(path: string, read: (body: unknown) => T | null, init?: RequestInit): Promise<T> {
    const { response, body } = await reachJson(`${this.propertyEndpoint()}${path}`, init);
    if (!response.ok)
      throw new MessageError(
        refusalMessage(body) ?? phrase('errors.propertyLookupFailed', { status: response.status }),
      );
    const answer = read(body);
    if (answer === null) throw new MessageError(phrase('errors.invalidResponse'));
    return answer;
  }

  private async searchProperties(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
    const paging = pagingOf(query, SEARCH_DEFAULT_LIMIT);
    const result = await this.propertyRequest('/search', (body) => (validPropertySearch(body) ? body : null), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: signal ?? null,
      body: JSON.stringify({
        query: query.query,
        ...paging,
        sources: query.sources?.map((source) => ({
          sourceAcronym: source.sourceAcronym,
          versionId: typeof source.version === 'object' ? source.version.id : undefined,
        })),
      }),
    });
    // The server states the window it answered; the picker counts pages, so the window becomes one.
    const pageSize = Math.max(1, result.request?.limit ?? paging.limit);
    const offset = result.currentOffset ?? paging.offset ?? 0;
    // A property with an address no constraint could name is left out, as a term with one is.
    const recordable = result.items.filter(({ property }) => validIri(property.iri));
    return {
      query: query.query,
      sources: [],
      results: {
        property: {
          totalCount: result.totalCount,
          countCapped: false,
          page: Math.floor(offset / pageSize) + 1,
          pageSize,
          receivedCount: result.items.length,
          collection: recordable.map(({ sourceAcronym, sourceName, versionId, property }): PropertyHit => ({
            type: 'property',
            sourceSystem: DEFAULT_SOURCE_SYSTEM,
            sourceAcronym,
            ...(sourceName ? { sourceName } : {}),
            versionId,
            termIri: property.iri,
            termLabel: property.label,
            propertyKind: property.kind,
            obsolete: property.obsolete,
            hasChildren: property.hasChildren,
          })),
        },
      },
    };
  }

  /**
   * Where a property sits, with a page of its children.
   *
   * The page size is stated rather than left to the server. The detail tells a full page from the
   * last one by its size, and the server's default grew from 50 to 100 under it, so every page
   * read as the last and a property's children past the first 100 could not be reached.
   */
  propertyHierarchy(hit: PropertyHit, signal?: AbortSignal, offset = 0): Promise<PropertyHierarchy> {
    return this.propertyRequest(
      `/hierarchy?${new URLSearchParams({
        source_acronym: hit.sourceAcronym,
        version_id: hit.versionId,
        property_iri: hit.termIri,
        kind: hit.propertyKind,
        offset: String(offset),
        limit: String(PROPERTY_CHILD_PAGE),
      })}`,
      (body) => readPropertyHierarchy(body, hit),
      { signal: signal ?? null },
    );
  }

  propertyVersions(
    acronym: string,
    signal?: AbortSignal,
  ): Promise<readonly (VersionInfo & { propertiesAvailable: boolean })[]> {
    return this.propertyRequest(`/versions?${new URLSearchParams({ source_acronym: acronym })}`, readPropertyVersions, {
      signal: signal ?? null,
    });
  }

  /**
   * Where one term sits in its ontology.
   *
   * Its own call rather than part of a search: a page of results is twenty-five terms and an author
   * asks this of one.
   *
   * The three outcomes are distinct because two of them are answers and one is not. A 404 is the
   * store saying what it holds, and it says which of the several reasons applies — a release nothing
   * answers to, a release that does not contain the term, a term the index does not hold — so the
   * server's own sentence is carried through rather than replaced by a guess. Any other status is a
   * failure, and a failure is not evidence about the store's contents.
   *
   * `valueSet` asks about a value set rather than a class or branch. The server then answers only
   * where the release holds the IRI with values below it, which a tree read cannot say. A value of
   * the collection, or a class of an ontology, is a term the release holds too.
   */
  async hierarchy(
    source: string | SourceRef,
    termIri: string,
    versionId?: string,
    signal?: AbortSignal,
    offset?: number,
    type?: 'valueSet',
  ): Promise<HierarchyOutcome> {
    const { sourceAcronym, sourceSystem } =
      typeof source === 'string' ? { sourceAcronym: source, sourceSystem: undefined } : source;
    const query = new URLSearchParams({ source_acronym: sourceAcronym, term_iri: termIri });
    if (sourceSystem) query.set('source_system', sourceSystem);
    if (versionId) {
      query.set('version_id', versionId);
    }
    if (offset) {
      query.set('offset', String(offset));
    }
    if (type) {
      query.set('kind', type);
    }
    if (this.endpoint === null) {
      return { kind: 'failed', reason: phrase('errors.terminologyNotConfigured') };
    }
    const { response, body } = await reachJson(`${this.endpoint}/hierarchy?${query}`, { signal: signal ?? null });
    if (response.status === 404) {
      return {
        kind: 'absent',
        reason: refusalMessage(body) ?? phrase('errors.termNotHeld', { iri: termIri, acronym: sourceAcronym }),
      };
    }
    if (!response.ok) {
      return {
        kind: 'failed',
        reason: refusalMessage(body) ?? phrase('errors.serverAnswered', { status: response.status }),
      };
    }
    const hierarchy = readHierarchy(body, sourceAcronym, termIri);
    if (!hierarchy) return { kind: 'failed', reason: phrase('errors.invalidResponse') };
    return { kind: 'found', hierarchy };
  }

  /**
   * Shadow-logs one picker selection to `POST /search/selections`, fire-and-forget.
   *
   * Fails closed when unconfigured and swallows all network or server errors so telemetry never
   * delays or disrupts selection.
   */
  recordSelection(selection: SearchSelection): void {
    if (this.endpoint === null) return;
    const init: RequestInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(selection),
      keepalive: true,
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
      init.signal = AbortSignal.timeout(SELECTION_TIMEOUT_MS);
    }
    void fetch(`${this.endpoint}/selections`, init).catch(() => undefined);
  }
}

/**
 * What a hierarchy request produced.
 *
 * `absent` and `failed` are kept apart because only the first says anything about the store. They
 * were one `null`, so a dropped connection and a term genuinely outside a pinned release reached the
 * author as the same sentence about what the store holds — and for a release identifier nothing
 * matched, that sentence was about a term nothing had looked for.
 */
export type HierarchyOutcome =
  | { readonly kind: 'found'; readonly hierarchy: Hierarchy }
  | { readonly kind: 'absent'; readonly reason: Message }
  | { readonly kind: 'failed'; readonly reason: Message };

function refusalMessage(body: unknown): string | null {
  if (body === null || typeof body !== 'object') {
    return null;
  }
  const message = (body as { message?: unknown }).message;
  return typeof message === 'string' && message.length > 0 ? message : null;
}

/**
 * The page size the picker asks for when a query names none.
 *
 * Stated on every request rather than left to the server, whose own default is larger. An offset is
 * counted in pages of this size, so a page fetched at the server's size would overlap the next one.
 */
const SEARCH_DEFAULT_LIMIT = 20;

/** How many of a property's children the detail reads at a time. */
export const PROPERTY_CHILD_PAGE = 50;

/**
 * A page asked for by number, stated as the server's paging states it: a limit, and an offset only
 * past the first page. The picker counts pages; the server takes offsets, and refuses a request that
 * sends both.
 */
function pagingOf(query: SearchQuery, defaultLimit: number): { limit: number; offset?: number } {
  const limit = query.pageSize ?? defaultLimit;
  const page = query.page ?? 1;
  return { limit, ...(page > 1 ? { offset: (page - 1) * limit } : {}) };
}
