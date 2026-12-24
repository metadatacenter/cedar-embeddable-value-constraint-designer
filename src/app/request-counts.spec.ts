import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import type { SearchKind } from './search/search-types';
import { at } from '../testing/at';

/**
 * How many requests the picker sends for what an author does.
 *
 * The picker and its client are the real ones. Only `fetch` is replaced, by a synthetic server that
 * answers after a fixed delay on the fake clock, so every count is exact and repeatable. The counts
 * record current behavior as a baseline for changes to caching or debounce. They are not targets,
 * and they say nothing about latency.
 *
 * jsdom lays nothing out, so the pages the picker fetches to fill a tall list are absent here.
 * `browser/tests/request-counts.spec.ts` counts those.
 */
const TERMS = 60;
const ONTOLOGIES = 450;
const PREFIXES = ['m', 'me', 'mel', 'mela', 'melan', 'melano', 'melanom', 'melanoma'];
const SEARCHED_PREFIXES = PREFIXES.slice(2);

interface SearchBody {
  readonly query: string;
  readonly types: readonly SearchKind[];
  readonly limit: number;
  readonly offset?: number;
  readonly includeVersions?: boolean;
}

interface SentRequest {
  readonly path: string;
  readonly query: string;
  readonly offset: number;
  cancelled: boolean;
}

const term = (index: number) => ({
  type: 'class',
  sourceSystem: 'bioportal',
  sourceAcronym: 'ONT0',
  termIri: `https://example.org/term/${index}`,
  termType: 'class',
  termLabel: `Term ${index}`,
  obsolete: false,
  hasChildren: false,
  descendantCount: 0,
});
const ontology = (index: number) => ({
  type: 'ontology',
  sourceSystem: 'bioportal',
  sourceAcronym: `ONT${index}`,
  matchCount: ONTOLOGIES - index,
});

function block(total: number, { limit, offset = 0 }: SearchBody, hit: (index: number) => object): object {
  const length = Math.max(0, Math.min(limit, total - offset));
  return {
    totalCount: total,
    countCapped: false,
    page: offset / limit + 1,
    pageSize: limit,
    collection: Array.from({ length }, (_, i) => hit(offset + i)),
  };
}

function searchAnswer(body: SearchBody): object {
  const results: Partial<Record<SearchKind, object>> = {};
  for (const kind of body.types) {
    if (kind === 'class') results[kind] = block(TERMS, body, term);
    else if (kind === 'ontology') results[kind] = block(ONTOLOGIES, body, ontology);
    else results[kind] = block(0, body, term);
  }
  return {
    query: body.query,
    sources: [
      {
        sourceSystem: 'bioportal',
        sourceAcronym: 'ONT0',
        served: 'local',
        pinnable: true,
        version: { id: 'new' },
        versionCount: 2,
        ...(body.includeVersions ? { versions: [{ id: 'new' }, { id: 'old' }] } : {}),
      },
    ],
    results,
  };
}

function answer(url: URL, body: SearchBody | null): object {
  if (url.pathname === '/search' && body) return searchAnswer(body);
  if (url.pathname === '/properties/search') return { totalCount: 0, items: [] };
  return {
    sourceAcronym: url.searchParams.get('source_acronym'),
    termIri: url.searchParams.get('term_iri'),
    termLabel: 'Term',
    totalCount: 0,
    descendantCount: 0,
    children: [],
  };
}

class SyntheticServer {
  readonly sent: SentRequest[] = [];
  latency: (query: string) => number = () => 100;
  /** Whether an abort reaches the request. Without it, a superseded answer still arrives. */
  honorsAbort = true;

  readonly fetch = (input: string, init: RequestInit = {}): Promise<unknown> => {
    const url = new URL(input);
    const body = init.body ? (JSON.parse(init.body as string) as SearchBody) : null;
    const request: SentRequest = {
      path: url.pathname,
      query: body?.query ?? '',
      offset: body?.offset ?? 0,
      cancelled: false,
    };
    this.sent.push(request);
    return new Promise((resolve, reject) => {
      let answered = false;
      const timer = setTimeout(() => {
        answered = true;
        resolve({ ok: true, status: 200, json: async () => answer(url, body) });
      }, this.latency(request.query));
      if (!this.honorsAbort) return;
      init.signal?.addEventListener('abort', () => {
        // The picker also aborts the signal of a finished request, which cancels nothing.
        if (answered) return;
        clearTimeout(timer);
        request.cancelled = true;
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  };

  /** The requests sent since the last call, counted by path, and how many of them were cancelled. */
  take(): Record<string, number> {
    const counts: Record<string, number> = {};
    const add = (key: string) => {
      counts[key] = (counts[key] ?? 0) + 1;
    };
    for (const request of this.sent.splice(0)) {
      add(request.path);
      if (request.cancelled) add('cancelled');
    }
    return counts;
  }
}

describe('requests the picker sends', () => {
  let server: SyntheticServer;

  beforeEach(() => {
    vi.useFakeTimers();
    server = new SyntheticServer();
    vi.stubGlobal('fetch', server.fetch);
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** Opens a picker for one constraint, which searches four kinds with one request. */
  function open(inputs: Record<string, unknown> = {}) {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    const settings = {
      terminologyBaseUrl: 'https://terms.example/',
      selectionMode: 'constraint',
      disableSelectionTelemetry: true,
      ...inputs,
    };
    for (const [name, value] of Object.entries(settings)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    const root = (fixture.nativeElement as HTMLElement).shadowRoot!;
    /** Lets time pass. The default outlasts every debounce and answer. */
    const wait = async (ms = 2_000) => {
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(ms);
      fixture.detectChanges();
    };
    const type = (text: string) => {
      const input = root.querySelector<HTMLInputElement>('label.search input')!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { picker: fixture.componentInstance, wait, type };
  }

  it.each([
    { pace: 249, latency: 100, searched: ['melanoma'], cancelled: 0 },
    { pace: 300, latency: 1_000, searched: SEARCHED_PREFIXES, cancelled: 5 },
    { pace: 400, latency: 100, searched: SEARCHED_PREFIXES, cancelled: 0 },
  ])(
    'typing "melanoma" at $pace ms a key against a $latency ms server cancels $cancelled',
    async ({ pace, latency, searched, cancelled }) => {
      server.latency = () => latency;
      const { wait, type } = open();
      for (const text of PREFIXES) {
        type(text);
        await wait(pace);
      }
      await wait();
      expect(server.sent.map((request) => request.query)).toEqual(searched);
      expect(server.sent.filter((request) => request.cancelled)).toHaveLength(cancelled);
    },
  );

  it.each([
    { selectionMode: 'term', sent: { '/search': 1 } },
    { selectionMode: 'constraint', sent: { '/search': 1 } },
    { selectionMode: 'constraints', sent: { '/search': 1, '/properties/search': 1 } },
  ])('one settled query in $selectionMode mode sends $sent', async ({ selectionMode, sent }) => {
    const { wait, type } = open({ selectionMode });
    type('melanoma');
    await wait();
    expect(server.take()).toEqual(sent);
  });

  it('cancels both requests of a superseded query in constraints mode', async () => {
    const { wait, type } = open({ selectionMode: 'constraints' });
    type('melanoma');
    await wait(300);
    type('melanomas');
    await wait();
    expect(server.take()).toEqual({ '/search': 2, '/properties/search': 2, cancelled: 2 });
  });

  it('sends nothing for white space around a query, and a new search for white space or case within it', async () => {
    const { wait, type } = open();
    type('skin cancer');
    await wait(200);
    // The space neither changes the query nor restarts its debounce.
    type('skin cancer ');
    await wait(50);
    expect(server.sent.map((request) => request.query)).toEqual(['skin cancer']);
    await wait();
    expect(server.take()).toEqual({ '/search': 1 });

    type('  skin cancer  ');
    await wait();
    expect(server.take()).toEqual({});
    type('skin  cancer');
    await wait();
    expect(server.take()).toEqual({ '/search': 1 });
    type('Skin  cancer');
    await wait();
    expect(server.take()).toEqual({ '/search': 1 });
    type('   ');
    await wait();
    expect(server.take()).toEqual({});
  });

  it('searches every ontology from three characters, and a named source from one', async () => {
    const everywhere = open();
    everywhere.type('me');
    await everywhere.wait();
    expect(server.take()).toEqual({});
    // The narrowing panel ranks ontologies from two characters, though the search declined them.
    void everywhere.picker['openNarrowing']();
    await everywhere.wait();
    expect(server.take()).toEqual({ '/search': 3 });
    everywhere.picker['closeNarrowing']();
    everywhere.type('mel');
    await everywhere.wait();
    expect(server.take()).toEqual({ '/search': 1 });

    const scoped = open({ sources: [{ sourceAcronym: 'ONT0' }] });
    scoped.type('m');
    await scoped.wait();
    expect(server.take()).toEqual({ '/search': 1 });
  });

  it('sends one request a page, one at a time, and none past the short page', async () => {
    const { picker, wait, type } = open({ selectionMode: 'constraints' });
    type('melanoma');
    await wait();
    expect(server.take()).toEqual({ '/search': 1, '/properties/search': 1 });

    void picker['loadMore']('class');
    void picker['loadMore']('class');
    await wait();
    void picker['loadMore']('class');
    await wait();
    void picker['loadMore']('class');
    await wait();
    expect(server.sent.map((request) => request.offset)).toEqual([25, 50]);
    expect(server.take()).toEqual({ '/search': 2 });
    expect(picker['response']()?.results.class?.collection).toHaveLength(TERMS);
  });

  it('shows every tab from one answer, and reads a ranking again for each order and each name looked up', async () => {
    const { picker, wait, type } = open();
    type('melanoma');
    await wait();
    server.take();

    for (const kind of ['branch', 'ontology', 'valueSet', 'class'] as const) {
      picker['showTab'](kind);
      await wait();
    }
    expect(server.take(), 'tabs').toEqual({});

    // A ranking of 450 ontologies is three pages of 200.
    void picker['openNarrowing']();
    await wait();
    expect(server.take(), 'panel opened').toEqual({ '/search': 3 });
    picker['closeNarrowing']();
    void picker['openNarrowing']();
    await wait();
    expect(server.take(), 'panel reopened').toEqual({});

    picker['setNarrowingOrder']('alpha');
    await wait();
    expect(server.take(), 'A to Z').toEqual({});
    picker['setNarrowingOrder']('relevance');
    await wait();
    expect(server.take(), 'recommended').toEqual({ '/search': 3 });
    picker['setNarrowingOrder']('matches');
    await wait();
    expect(server.take(), 'back to matches').toEqual({ '/search': 3 });

    for (const text of ['c', 'ca', 'can']) {
      picker['narrowingFilter'].set(text);
      await wait(100);
    }
    await wait();
    expect(server.take(), 'name typed quickly').toEqual({ '/search': 3 });
    picker['narrowingFilter'].set('');
    await wait();
    expect(server.take(), 'name cleared').toEqual({});
    picker['narrowingFilter'].set('can');
    await wait();
    expect(server.take(), 'same name again').toEqual({ '/search': 3 });

    for (const sourceAcronym of ['ONT1', 'ONT2']) {
      picker['toggleCandidate']({ sourceSystem: 'bioportal', sourceAcronym });
      await wait();
    }
    expect(server.take(), 'ontologies ticked').toEqual({});
    picker['applyNarrowing']();
    await wait();
    expect(server.take(), 'filter applied').toEqual({ '/search': 1 });
    picker['clearNarrowing']();
    await wait();
    expect(server.take(), 'filter cleared').toEqual({ '/search': 1 });
  });

  it('keeps trees and releases for one answer, and nothing once another replaces it', async () => {
    const { picker, wait, type } = open();
    const search = async (text: string) => {
      type(text);
      await wait();
    };
    const first = () => at(picker['response']()!.results.class!.collection, 0);
    const mark = async () => {
      picker['mark'](first());
      await wait();
    };
    const pin = async (id: string, index: number) => {
      picker['pinTo'](first(), { id }, index);
      await wait();
    };
    const toggleHistory = async () => {
      void picker['openHistory']('ONT0');
      await wait();
    };
    await search('melanoma');
    server.take();

    await mark();
    expect(server.take(), 'row opened').toEqual({ '/search/hierarchy': 1 });
    await mark();
    await mark();
    expect(server.take(), 'row closed and reopened').toEqual({});
    await toggleHistory();
    expect(server.take(), 'releases opened').toEqual({ '/search': 1 });
    await toggleHistory();
    await toggleHistory();
    expect(server.take(), 'releases closed and reopened').toEqual({});
    await pin('old', 1);
    expect(server.take(), 'older release').toEqual({ '/search/hierarchy': 1 });
    await pin('new', 0);
    await pin('old', 1);
    expect(server.take(), 'current release and older one again').toEqual({});
    await pin('new', 0);

    await search('melanomas');
    await search('melanoma');
    expect(server.take(), 'another query and back').toEqual({ '/search': 2 });
    await mark();
    await toggleHistory();
    expect(server.take(), 'same row and releases').toEqual({ '/search/hierarchy': 1, '/search': 1 });
  });

  it('searches again for a query edited and restored, and once for each picker on the page', async () => {
    const { wait, type } = open();
    type('melanoma');
    await wait();
    server.take();
    type('melanom');
    await wait(100);
    type('melanoma');
    await wait();
    expect(server.take(), 'edited and restored').toEqual({ '/search': 1 });

    open({ query: 'melanoma' });
    open({ query: 'melanoma' });
    await wait();
    expect(server.take(), 'two more pickers').toEqual({ '/search': 2 });
  });

  it('drops a late answer without asking again, and cancels a page its query no longer needs', async () => {
    const { picker, wait, type } = open();
    server.honorsAbort = false;
    server.latency = (query) => (query === 'melanoma' ? 1_000 : 100);
    type('melanoma');
    await wait(300);
    type('melanomas');
    await wait(400);
    expect(picker['response']()?.query).toBe('melanomas');
    await wait();
    expect(picker['response']()?.query, 'after the late answer').toBe('melanomas');
    expect(server.take()).toEqual({ '/search': 2 });

    server.honorsAbort = true;
    void picker['loadMore']('class');
    type('carcinoma');
    await wait();
    expect(server.take()).toEqual({ '/search': 2, cancelled: 1 });
    expect(picker['response']()?.query).toBe('carcinoma');
    expect(picker['pageOf']('class')).toBe(1);
  });
});
