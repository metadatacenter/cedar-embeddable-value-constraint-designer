import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { hierarchyRows } from './search/hierarchy-rows';
import { TAB_ORDER } from './search/search-types';
import { TerminologyClient } from './search/terminology-client';
import { ClassHit, SearchQuery, SearchResponse } from './search/search-types';
import { at } from '../testing/at';

/**
 * The answer with its first page full, as the server sends every page but the last. The fixture
 * holds two terms, and a first page that short is the whole list, which asks for no second one.
 */
function fullPage(response: SearchResponse): SearchResponse {
  const held = response.results.class!;
  const first = held.collection[0] as ClassHit;
  const padding = Array.from({ length: 25 - held.collection.length }, (_, i) => ({
    ...first,
    termIri: `${first.termIri}/more${i}`,
    termLabel: `More melanoma ${i}`,
  }));
  return {
    ...response,
    results: { ...response.results, class: { ...held, collection: [...held.collection, ...padding] } },
  };
}

/** A client that answers from a fixture, so these specs need no server. */
class StubClient {
  lastQuery: SearchQuery | null = null;
  /** Recorded rather than ignored: the picker sets this from its input on every change. */
  baseUrl: string | null = null;

  setBaseUrl(baseUrl: string | null): void {
    this.baseUrl = baseUrl;
  }

  response: SearchResponse = {
    query: 'melanoma',
    sources: [
      {
        sourceSystem: 'bioportal',
        sourceAcronym: 'NCIT',
        sourceName: 'National Cancer Institute Thesaurus',
        served: 'local',
        pinnable: true,
        version: { id: 'hash', declaredVersion: '26.07d' },
      },
      { sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: true },
      {
        sourceSystem: 'agroportal',
        sourceAcronym: 'GONE',
        served: 'unavailable',
        pinnable: false,
        reason: 'sourceUnknown',
      },
    ],
    results: {
      class: {
        totalCount: 5439,
        countCapped: false,
        distinctLabelCount: 2552,
        distinctLabelCountCapped: false,
        page: 1,
        pageSize: 25,
        collection: [
          {
            type: 'class',
            sourceSystem: 'bioportal',
            sourceAcronym: 'NCIT',
            termIri: 'http://ncit/Melanoma',
            termType: 'class',
            termLabel: 'Melanoma',
            obsolete: false,
            hasChildren: true,
            descendantCount: 321,
          },
          {
            type: 'class',
            sourceSystem: 'bioportal',
            sourceAcronym: 'DOID',
            termIri: 'http://doid/melanoma',
            termType: 'class',
            termLabel: 'melanoma',
            obsolete: false,
            hasChildren: true,
            descendantCount: 31,
          },
        ],
      },
    },
  };

  /** Set to hold the next answer open, so a test can drive an interleaving the clock cannot. */
  hold: { promise: Promise<void>; release: () => void } | null = null;

  /** Holds every answer from now until the returned function is called. */
  holdAnswers(): () => void {
    let release!: () => void;
    const promise = new Promise<void>((resolve) => (release = resolve));
    this.hold = { promise, release };
    return () => {
      this.hold = null;
      release();
    };
  }

  async search(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
    this.lastQuery = query;
    if (this.hold) {
      // A held answer honors its abort signal the way fetch does, so a spec can drive the
      // interleaving where a request dies while it is still in the air.
      await Promise.race([
        this.hold.promise,
        new Promise<never>((_resolve, reject) => {
          const abort = () => reject(new DOMException('The user aborted a request.', 'AbortError'));
          if (signal?.aborted) {
            abort();
          } else {
            signal?.addEventListener('abort', abort, { once: true });
          }
        }),
      ]);
    }
    return this.response;
  }
}

describe('CedarEmbeddableTermPicker', () => {
  let client: StubClient;

  beforeEach(() => {
    client = new StubClient();
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });

  function shadow(fixture: { nativeElement: { shadowRoot: ShadowRoot } }): ShadowRoot {
    return fixture.nativeElement.shadowRoot;
  }

  /** Narrows through the panel as an author does: open it, tick the ontology, Apply. */
  function narrowTo(
    fixture: ReturnType<typeof TestBed.createComponent<CedarEmbeddableTermPicker>>,
    acronym: string,
    sourceSystem?: string,
  ): void {
    const picker = fixture.componentInstance;
    void picker['openNarrowing']();
    picker['toggleCandidate']({ sourceSystem, sourceAcronym: acronym });
    picker['applyNarrowing']();
  }

  function createPicker() {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    return fixture;
  }

  async function settle(): Promise<void> {
    // The search is debounced, so a spec has to wait the debounce out rather than the microtask.
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  it('keeps details with their tab and clears every tab when a new answer arrives', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    const term = at(client.response.results.class!.collection, 0);
    picker['toggle']('Melanoma', [term]);
    await fixture.whenStable();
    expect(shadow(fixture).querySelector('.chosen')?.textContent).toContain('Melanoma');

    for (const tab of ['branch', 'ontology', 'valueSet', 'property'] as const) {
      picker['showTab'](tab);
      await fixture.whenStable();
      expect(shadow(fixture).querySelector('.selection-heading')).toBeNull();
      expect(picker['picked']()).toBeNull();
    }
    picker['showTab']('class');
    await fixture.whenStable();
    expect(picker['picked']()).toBe(term);
    expect(shadow(fixture).querySelector('.chosen')?.textContent).toContain('Melanoma');

    picker['showTab']('ontology');
    picker['mark']({
      type: 'ontology',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termCount: 31,
    });
    await fixture.whenStable();
    expect(shadow(fixture).querySelector('.selection-heading')?.textContent).toContain('Ontology');
    picker['showTab']('class');
    expect(picker['picked']()).toBe(term);
    picker['showTab']('ontology');
    expect(picker['picked']()?.type).toBe('ontology');

    fixture.componentRef.setInput('query', 'another');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    picker['showTab']('class');
    expect(picker['picked']()).toBeNull();
    picker['showTab']('ontology');
    expect(picker['picked']()).toBeNull();
  });

  it('offers only terms and searches the fixed source when collecting a default', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'term');
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NCIT' }]);
    fixture.componentRef.setInput('query', 'me');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    expect(shadow(fixture).querySelectorAll('.tab')).toHaveLength(1);
    expect(client.lastQuery?.types).toEqual(['class']);
    expect(client.lastQuery?.sources).toEqual([{ sourceAcronym: 'NCIT' }]);
    expect(shadow(fixture).querySelector('.narrowing')?.textContent).toContain('NCIT');
  });

  it('refuses vocabulary selections in term mode', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'term');
    await fixture.whenStable();
    const selected = vi.fn();
    fixture.componentInstance.selected.subscribe(selected);
    // Exercise the final guard, including a stale row from a previous selection mode.
    const picker = fixture.componentInstance as unknown as { choose(hit: unknown): void };
    picker.choose({ type: 'ontology', sourceAcronym: 'NCIT' });
    expect(selected).not.toHaveBeenCalled();
    picker.choose({ type: 'class', sourceAcronym: 'NCIT', termIri: 'urn:term', termLabel: 'Term' });
    expect(selected).toHaveBeenCalledOnce();
  });

  it('names the five kinds a query answers', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    const tabs = [...shadow(fixture).querySelectorAll('.tab')].map(
      (tab) => (tab.textContent ?? '').trim().split(/\s+/)[0],
    );
    expect(tabs).toEqual(TAB_ORDER.map((kind) => (kind === 'valueSet' ? 'Value' : tabsLabel(kind))));
  });

  it('collapses identical labels into one row, counting the ontologies that offer it', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const rows = [...shadow(fixture).querySelectorAll('.rowhead')];
    expect(rows.length).toBe(1);
    expect(at(rows, 0).textContent).toContain('2 ontologies');
  });

  it('shows the collapsed count on the terms tab, not the hit count', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const terms = shadow(fixture).querySelector('.tab');
    expect(terms?.textContent).toContain('2,552');
    expect(terms?.textContent).not.toContain('5,439');
  });

  it('reports a source it could not search rather than letting it look like no matches', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const notice = shadow(fixture).querySelector('.notice');
    expect(notice?.textContent).toContain('GONE');
    expect(notice?.textContent).toContain('sourceUnknown');
  });

  it('offers the release count only where there is more than one release', async () => {
    client.response = {
      ...client.response,
      sources: [
        { ...at(client.response.sources, 0), versionCount: 3 },
        { ...at(client.response.sources, 1), versionCount: 1 },
        at(client.response.sources, 2),
      ],
      results: {
        branch: {
          totalCount: 2,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [
            {
              type: 'branch',
              sourceSystem: 'bioportal',
              sourceAcronym: 'NCIT',
              termBaseIri: 'http://ncit/Melanoma',
              termBaseLabel: 'Melanoma',
              descendantCount: 321,
              obsolete: false,
            },
            {
              type: 'branch',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termBaseIri: 'http://doid/melanoma',
              termBaseLabel: 'melanoma',
              descendantCount: 31,
              obsolete: false,
            },
          ],
        },
      },
    };
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    at(shadow(fixture).querySelectorAll<HTMLButtonElement>('.tab'), 1).click();
    await fixture.whenStable();

    // Both branches carry the same label, so they fold into one row and the ontologies sit inside it.
    const rows = shadow(fixture).querySelectorAll('.rowhead');
    expect(rows.length).toBe(1);
    expect(at(rows, 0).textContent).toContain('2 ontologies');

    at(rows, 0).dispatchEvent(new Event('click'));
    await fixture.whenStable();

    // One release is nothing to open, so that row shows its version and no way in.
    expect(shadow(fixture).querySelectorAll('button.of').length).toBe(1);
    expect(shadow(fixture).querySelectorAll('.version').length).toBe(2);
  });

  it("states a value set's line and the selection's source in full, as titles", async () => {
    client.response = {
      ...client.response,
      sources: [{ ...at(client.response.sources, 0), authorityLabel: 'BioPortal' }, at(client.response.sources, 1)],
      results: {
        valueSet: {
          totalCount: 3,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [
            {
              type: 'valueSet',
              sourceSystem: 'bioportal',
              sourceAcronym: 'NCIT',
              termBaseIri: 'http://ncit/C-melanoma-stage',
              termBaseLabel: 'Melanoma Clinical Stage Value Set',
              termCount: 12,
              matchedTerms: [
                { termIri: 'http://ncit/C-stage-1', termLabel: 'Stage I Cutaneous Melanoma' },
                { termIri: 'http://ncit/C-stage-2' },
              ],
            },
            // No name, no authority and no matched term: the IRI stands for the name, and the line is
            // what is left. A blank name is no name.
            { type: 'valueSet', sourceSystem: 'bioportal', sourceAcronym: 'DOID', termBaseIri: 'http://doid/vs' },
            {
              type: 'valueSet',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termBaseIri: 'http://doid/vs-blank',
              termBaseLabel: '  ',
            },
          ],
        },
      },
    };
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const tabs = [...shadow(fixture).querySelectorAll<HTMLButtonElement>('.tab')];
    at(tabs, TAB_ORDER.indexOf('valueSet')).click();
    await fixture.whenStable();

    // The name and the source, whose copy it is, then the terms that matched, an IRI where a term has no label.
    const lines = [...shadow(fixture).querySelectorAll<HTMLElement>('.row.pick > .grow.ellipsis')];
    expect(lines.map((line) => line.title)).toEqual([
      'Melanoma Clinical Stage Value Set NCIT · BioPortal · Stage I Cutaneous Melanoma, http://ncit/C-stage-2',
      'http://doid/vs DOID',
      'http://doid/vs-blank DOID',
    ]);
    // The name keeps its own title inside the line.
    const names = lines.map((line) => line.querySelector<HTMLElement>('.title'));
    expect(names.map((name) => name?.title)).toEqual([
      'Melanoma Clinical Stage Value Set',
      'http://doid/vs',
      'http://doid/vs-blank',
    ]);
    expect(names.map((name) => name?.textContent?.trim())).toEqual([
      'Melanoma Clinical Stage Value Set',
      'http://doid/vs',
      'http://doid/vs-blank',
    ]);

    // The source line's title is its text: a name with its acronym, or the acronym alone.
    const about = () => shadow(fixture).querySelector<HTMLElement>('.chosen .about');
    at(shadow(fixture).querySelectorAll<HTMLElement>('.row.pick'), 0).click();
    await fixture.whenStable();
    expect(about()?.textContent?.trim()).toBe('National Cancer Institute Thesaurus (NCIT)');
    expect(about()?.title).toBe('National Cancer Institute Thesaurus (NCIT)');
    at(shadow(fixture).querySelectorAll<HTMLElement>('.row.pick'), 1).click();
    await fixture.whenStable();
    expect(about()?.textContent?.trim()).toBe('DOID');
    expect(about()?.title).toBe('DOID');
    // The selection bar names a nameless set as its row does.
    at(shadow(fixture).querySelectorAll<HTMLElement>('.row.pick'), 2).click();
    await fixture.whenStable();
    expect(shadow(fixture).querySelector<HTMLElement>('.chosen strong')?.title).toBe('http://doid/vs-blank');
  });

  it('lists the results, each with its name as the button that opens it', async () => {
    client.response = {
      ...client.response,
      sources: [{ ...at(client.response.sources, 0), versionCount: 3 }, at(client.response.sources, 1)],
    };
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    shadow(fixture).querySelector<HTMLButtonElement>('.rowhead')?.click();
    await fixture.whenStable();

    // One list item a result, in a list, and no row an option or a Tab stop of its own.
    const items = [...shadow(fixture).querySelectorAll<HTMLElement>('.children > ul.hits > li.hit')];
    expect(items).toHaveLength(2);
    const rows = items.map((item) => item.querySelector<HTMLElement>(':scope > .child.pick'));
    expect(shadow(fixture).querySelectorAll('[role="option"], .pick[tabindex], .pick[aria-selected]')).toHaveLength(0);

    // The row's buttons: its name, and the release count where there are releases to show.
    const names = rows.map((row) => row?.querySelector<HTMLButtonElement>(':scope > button.opens'));
    expect(names.map((name) => name?.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'NCIT· National Cancer Institute Thesaurus',
      'DOID· DOID',
    ]);
    expect(rows.map((row) => row?.querySelectorAll('button').length)).toEqual([2, 1]);

    // Opening a fold selects its first row. The bar's heading names the selection, and so does the
    // row's button, since a button takes no selected state.
    expect(names.map((name) => name?.getAttribute('aria-description'))).toEqual(['Selected term', '']);
    expect(names.map((name) => name?.getAttribute('aria-expanded'))).toEqual(['false', 'false']);

    // A click on the name bubbles to the row, which opens the row's detail inside its list item.
    names[1]?.click();
    await fixture.whenStable();
    expect(names.map((name) => name?.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    expect(names.map((name) => name?.getAttribute('aria-description'))).toEqual(['', 'Selected term']);
    expect(at(items, 1).querySelector('.selection-detail')).not.toBeNull();
    // A second click closes the detail and keeps the selection.
    rows[1]?.click();
    await fixture.whenStable();
    expect(names[1]?.getAttribute('aria-expanded')).toBe('false');
    expect(names[1]?.getAttribute('aria-description')).toBe('Selected term');
    expect(at(items, 1).querySelector('.selection-detail')).toBeNull();

    // The release count opens the history, inside the same list item, and leaves the row unmarked.
    rows[0]?.querySelector<HTMLButtonElement>('button.of')?.click();
    await fixture.whenStable();
    expect(at(items, 0).querySelector('.history')).not.toBeNull();
    expect(names[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(names[0]?.getAttribute('aria-description')).toBe('');
  });

  it('emits no version while the author stays on latest', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    let emitted: unknown = null;
    fixture.componentInstance.selected.subscribe((constraint) => (emitted = constraint));
    shadow(fixture).querySelector<HTMLButtonElement>('.rowhead')?.click();
    await fixture.whenStable();
    // A row is chosen by confirming it, not by a single click, so this is the double click.
    shadow(fixture)
      .querySelector<HTMLElement>('.child.pick')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));

    // Freeze-on-publish resolves an unpinned constraint at publish time, so latest keeps meaning
    // latest until then. Writing today's version instead would silently pin it.
    expect(emitted).not.toBeNull();
    expect((emitted as { version?: unknown }).version).toBeUndefined();
  });

  it('appends the next page of one tab, and keeps the sources it learns', async () => {
    client.response = fullPage(client.response);
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    // Page two names an ontology page one never did; a row reads its name from the envelope, so the
    // blocks have to accumulate rather than be replaced.
    client.response = {
      ...client.response,
      sources: [
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'LATER',
          sourceName: 'An Ontology From Page Two',
          served: 'local',
          pinnable: true,
        },
      ],
      results: {
        class: {
          totalCount: 5439,
          countCapped: false,
          distinctLabelCount: 2552,
          distinctLabelCountCapped: false,
          page: 2,
          pageSize: 25,
          collection: [
            {
              type: 'class',
              sourceSystem: 'bioportal',
              sourceAcronym: 'LATER',
              termIri: 'http://later/melanoma',
              termType: 'class',
              termLabel: 'Intraocular melanoma',
              obsolete: false,
              hasChildren: false,
              descendantCount: 0,
            },
          ],
        },
      },
    };

    // Scrolling the list to its end is what asks for more, so this is that scroll.
    const list = shadow(fixture).querySelector<HTMLElement>('.results')!;
    Object.defineProperty(list, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(list, 'clientHeight', { value: 400, configurable: true });
    list.scrollTop = 600;
    list.dispatchEvent(new Event('scroll'));
    await fixture.whenStable();
    await fixture.whenStable();

    // Only the terms were asked for.
    expect(client.lastQuery?.types).toEqual(['class']);
    expect(client.lastQuery?.page).toBe(2);

    // The page arrived under the rows already there rather than replacing them.
    const rows = shadow(fixture).querySelectorAll('.rowhead');
    expect(rows.length).toBeGreaterThan(1);
    expect(at(rows, -1).textContent).toContain('Intraocular melanoma');

    at(shadow(fixture).querySelectorAll<HTMLButtonElement>('.rowhead'), rows.length - 1).click();
    await fixture.whenStable();
    expect(shadow(fixture).querySelector('.child')?.textContent).toContain('An Ontology From Page Two');
  });

  it('narrows every tab at once, and re-asks from page one', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    narrowTo(fixture, 'NCIT');
    await settle();
    await fixture.whenStable();

    // One filter, carried on the request rather than applied to the rows that came back.
    expect(client.lastQuery?.sources).toEqual([{ sourceAcronym: 'NCIT' }]);
    expect(client.lastQuery?.page).toBeUndefined();
    expect(shadow(fixture).querySelector('.narrowing')?.textContent).toContain('NCIT');

    fixture.componentInstance['clearNarrowing']();
    await settle();
    await fixture.whenStable();
    expect(client.lastQuery?.sources).toBeUndefined();
    // The chip stays — it is the way back in — but its clearing segment goes with the filter.
    expect(shadow(fixture).querySelectorAll('.filter-chip .clear').length).toBe(0);
    expect(shadow(fixture).querySelector('.narrowing')?.textContent).toContain('All ontologies');
  });

  it('names the system of a source outside BioPortal when it narrows to one', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    narrowTo(fixture, 'NCIT', 'AgroPortal');
    await settle();
    await fixture.whenStable();
    expect(client.lastQuery?.sources).toEqual([{ sourceSystem: 'agroportal', sourceAcronym: 'NCIT' }]);

    // BioPortal stays unnamed, as every request named it before other systems could be named.
    fixture.componentInstance['clearNarrowing']();
    narrowTo(fixture, 'NCIT', 'BioPortal');
    await settle();
    await fixture.whenStable();
    expect(client.lastQuery?.sources).toEqual([{ sourceAcronym: 'NCIT' }]);
  });

  it('holds what is ticked in the narrowing panel as a draft until Apply', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const picker = fixture.componentInstance;

    void picker['openNarrowing']();
    picker['toggleCandidate']({ sourceAcronym: 'NCIT' });
    await settle();
    // Ticked, and nothing asked: a run of clicks is one search, made on Apply.
    expect(client.lastQuery?.sources).toBeUndefined();

    picker['closeNarrowing']();
    await settle();
    await fixture.whenStable();
    expect(picker['narrowedTo']()).toEqual([]);
    expect(client.lastQuery?.sources).toBeUndefined();

    // Reopened, the panel starts from the filter as it stands, not from the draft it dropped.
    void picker['openNarrowing']();
    expect(picker['narrowingDraft']()).toEqual([]);
  });

  it('distinguishes positive, zero, and omitted match counts on ontology rows', async () => {
    vi.spyOn(client, 'search').mockResolvedValue({
      query: 'disease',
      sources: [
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'DOID',
          sourceName: 'Human Disease Ontology',
          served: 'local',
          pinnable: true,
        },
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'EMPTY',
          sourceName: 'Empty Disease Ontology',
          served: 'local',
          pinnable: true,
        },
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'PINNED',
          sourceName: 'Pinned Disease Ontology',
          served: 'local',
          pinnable: true,
        },
      ],
      results: {
        ontology: {
          collection: [
            { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'DOID', matchCount: 1579 },
            { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'EMPTY', matchCount: 0 },
            { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'PINNED' },
          ],
          totalCount: 3,
          countCapped: false,
          page: 1,
          pageSize: 50,
        },
      },
    });
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'disease');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const rows = fixture.componentInstance['ontologyRows']();
    expect(rows.map((r) => [r.hit.sourceAcronym, r.countText])).toEqual([
      ['DOID', '1,579 matching terms'],
      ['EMPTY', 'no terms match'],
      ['PINNED', ''],
    ]);
  });

  it('finds and applies an ontology beyond the first thousand narrowing candidates', async () => {
    const collection = Array.from({ length: 1001 }, (_, i) => ({
      type: 'ontology' as const,
      sourceSystem: 'bioportal',
      sourceAcronym: i === 1000 ? 'UBERON' : `SOURCE${i}`,
      matchCount: 1,
    }));
    const pages: number[] = [];
    const originalSearch = client.search.bind(client);
    vi.spyOn(client, 'search').mockImplementation(async (query, signal) => {
      if (query.ontologyOrder !== 'matches' && query.query !== 'UBERON') return originalSearch(query, signal);
      const page = query.page ?? 1;
      pages.push(page);
      const batch = collection.slice((page - 1) * 200, page * 200);
      return {
        query: query.query,
        sources: batch.map((hit) => ({ ...hit, served: 'local' as const, pinnable: true })),
        results: { ontology: { collection: batch, totalCount: 1001, countCapped: false, page, pageSize: 200 } },
      };
    });
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'organ');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    // The ranking's names join the answer once it is whole, not a page at a time: each merge
    // replaced the answer, and every reading of the results drawn from it.
    const merges = vi.spyOn(fixture.componentInstance['response'], 'update');
    await fixture.componentInstance['openNarrowing']();
    await fixture.whenStable();
    expect(pages).toEqual([1, 2, 3, 4, 5, 6]);
    expect(merges).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance['sourceOf']({ sourceAcronym: 'UBERON' })?.sourceAcronym).toBe('UBERON');
    const finder = shadow(fixture).querySelector<HTMLInputElement>('.finder input')!;
    finder.value = 'UBERON';
    finder.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const candidate = shadow(fixture).querySelector<HTMLLabelElement>('.candidate')!;
    expect(candidate.textContent).toContain('UBERON');
    candidate.querySelector<HTMLInputElement>('input')!.click();
    fixture.componentInstance['applyNarrowing']();
    await settle();
    await fixture.whenStable();
    expect(client.lastQuery?.sources).toEqual([{ sourceAcronym: 'UBERON' }]);
  });

  it('stops asking for ranking pages once a page adds nothing, or after fifty', async () => {
    const pages: number[] = [];
    let endless = false;
    const originalSearch = client.search.bind(client);
    vi.spyOn(client, 'search').mockImplementation(async (query, signal) => {
      if (query.ontologyOrder !== 'matches') return originalSearch(query, signal);
      const page = query.page ?? 1;
      pages.push(page);
      // Either a server that ignores the page asked for, or one whose list never ends.
      const batch = Array.from({ length: 200 }, (_, i) => ({
        type: 'ontology' as const,
        sourceSystem: 'bioportal',
        sourceAcronym: endless ? `P${page}S${i}` : `S${i}`,
        matchCount: 1,
      }));
      return {
        query: query.query,
        sources: [],
        results: { ontology: { collection: batch, totalCount: 10_000, countCapped: true, page, pageSize: 200 } },
      };
    });
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'organ');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    await fixture.componentInstance['openNarrowing']();
    expect(pages).toEqual([1, 2]);
    expect(fixture.componentInstance['candidates']()).toHaveLength(200);

    endless = true;
    pages.length = 0;
    fixture.componentInstance['closeNarrowing']();
    fixture.componentRef.setInput('query', 'organs');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    await fixture.componentInstance['openNarrowing']();
    expect(pages).toHaveLength(50);
    expect(fixture.componentInstance['candidates']()).toHaveLength(10_000);
  });

  it('keeps the answered rows on screen while the next search runs', async () => {
    client.response = fullPage(client.response);
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const rows = () => shadow(fixture).querySelectorAll('.rowhead').length;
    expect(rows()).toBeGreaterThan(0);

    const release = client.holdAnswers();
    fixture.componentRef.setInput('query', 'melanomas');
    await fixture.whenStable();
    // Before the debounce and during the search: the last answer stays until this one replaces it.
    // Emptying the list here collapsed the dialog around it and said nothing matched.
    expect(rows()).toBeGreaterThan(0);
    await settle();
    await fixture.whenStable();
    expect(rows()).toBeGreaterThan(0);
    expect(shadow(fixture).querySelector('.empty')).toBeNull();
    // Nor is the next page of a query nobody is asking any more appended to it.
    const asked = client.lastQuery;
    await fixture.componentInstance['loadMore']('class');
    expect(client.lastQuery).toBe(asked);

    release();
    await settle();
    await fixture.whenStable();
    expect(rows()).toBeGreaterThan(0);
  });

  it('does not search the whole corpus for the characters typed on the way to a word', async () => {
    // The first few characters match most of the corpus, so they are the expensive ones and the
    // least likely to be what the author meant. Nothing is asked until the query is long enough.
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'ce');
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await fixture.whenStable();

    expect(client.lastQuery).toBeNull();
    expect(shadow(fixture).querySelector('.notice')?.textContent).toContain('at least 3 characters');
    // Nothing was searched, so nothing is said to have failed to match.
    expect(shadow(fixture).querySelector('.empty')).toBeNull();
  });

  it('searches a short query once it is narrowed to a source', async () => {
    // A scoped search reads one ontology, so the cost the floor exists for is not there. An author
    // hunting a two-letter code narrows first and types it freely.
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    narrowTo(fixture, 'NCIT');
    fixture.componentRef.setInput('query', 'ce');
    await settle();
    await fixture.whenStable();

    expect(client.lastQuery?.query).toBe('ce');
    expect(client.lastQuery?.sources).toEqual([{ sourceAcronym: 'NCIT' }]);
  });

  it('does not let a page fetched for an older query land on a newer one', async () => {
    client.response = fullPage(client.response);
    // The stub answers instantly, so the interleaving this guards against cannot arise by timing.
    // Drive it directly: ask for more, change the query underneath, and let the answer arrive.
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const release = client.holdAnswers();
    const pending = fixture.componentInstance['loadMore']('class');
    // The author types on while page two is still in the air.
    fixture.componentRef.setInput('query', 'carcinoma');
    release();
    await pending;
    await fixture.whenStable();

    // Page two was fetched for melanoma and the box now says carcinoma, so it must not be appended:
    // the page counter is what the append advances, and the stub's fixed answer hides a row count.
    expect(fixture.componentInstance['pageOf']('class')).toBe(1);
  });

  it("an aborted page fetch is not reported as the new query's failure", async () => {
    client.response = fullPage(client.response);
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const release = client.holdAnswers();
    const pending = fixture.componentInstance['loadMore']('class');
    // The author types on and the debounce elapses, so the new search aborts the page in the air.
    fixture.componentRef.setInput('query', 'carcinoma');
    await settle();
    await pending;

    // The rejection was the abort, not an error of the query on screen — and the new search set
    // `searching` for itself, so the dead page must not blank it mid-search.
    expect(fixture.componentInstance['error']()).toBeNull();
    expect(fixture.componentInstance['searching']()).toBe(true);

    release();
    await fixture.whenStable();
    expect(fixture.componentInstance['error']()).toBeNull();
    expect(fixture.componentInstance['pageOf']('class')).toBe(1);
  });

  it('an aborted candidate load is swallowed rather than left to reject unhandled', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();

    const release = client.holdAnswers();
    // Rejecting would make this await throw, which is exactly what an author's template handler
    // cannot do anything with.
    const pending = fixture.componentInstance['openNarrowing']();
    fixture.componentRef.setInput('query', 'carcinoma');
    await settle();
    await pending;

    release();
    await fixture.whenStable();
    expect(fixture.componentInstance['error']()).toBeNull();
  });

  it('tells the host when the author closes without choosing', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    let cancelled = 0;
    fixture.componentInstance.cancelled.subscribe(() => (cancelled += 1));
    [...shadow(fixture).querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Cancel')
      ?.click();
    expect(cancelled).toBe(1);
  });

  it('stops saying it is searching once the query is too short to send', async () => {
    const fixture = createPicker();
    const release = client.holdAnswers();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    const picker = fixture.componentInstance;
    expect(picker['searching']()).toBe(true);
    fixture.componentRef.setInput('query', 'me');
    await fixture.whenStable();
    // Well inside the wait before the picker declines the query and says why.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(picker['searching']()).toBe(false);
    expect(shadow(fixture).querySelector('.working')?.classList.contains('idle')).toBe(true);
    release();
  });

  it('closes the narrowing panel when a fixed scope replaces its chip', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    const picker = fixture.componentInstance;
    await picker['openNarrowing']();
    await fixture.whenStable();
    expect(picker['choosingNarrowing']()).toBe(true);
    const unlistening = vi.spyOn(document, 'removeEventListener');
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NCIT' }]);
    await fixture.whenStable();
    expect(picker['choosingNarrowing']()).toBe(false);
    expect(unlistening.mock.calls.some(([type]) => type === 'scroll')).toBe(true);
    unlistening.mockRestore();
  });

  it('leaves Escape to an input method that is composing, and to a control that handled it', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    let cancelled = 0;
    fixture.componentInstance.cancelled.subscribe(() => (cancelled += 1));
    const field = shadow(fixture).querySelector<HTMLInputElement>('input[type=search]')!;
    const escape = (init: KeyboardEventInit) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, ...init }));
    escape({ isComposing: true });
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
    handled.preventDefault();
    field.dispatchEvent(handled);
    expect(cancelled).toBe(0);
    escape({});
    expect(cancelled).toBe(1);
  });

  it('keeps the query when Escape leaves the picker, by preventing the search field from erasing it', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    let cancelled = 0;
    fixture.componentInstance.cancelled.subscribe(() => (cancelled += 1));
    const field = shadow(fixture).querySelector<HTMLInputElement>('input[type=search]')!;
    const leaving = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
    field.dispatchEvent(leaving);
    expect(cancelled).toBe(1);
    expect(leaving.defaultPrevented).toBe(true);
  });

  it('closes an open constraint before leaving the picker on Escape, and returns focus to its summary', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [
        { sourceType: 'ontology-branch', sourceId: 'NCIT', branchRootId: 'urn:root', branchRootName: 'Root' },
      ],
      actions: [],
    });
    await fixture.whenStable();
    let cancelled = 0;
    fixture.componentInstance.cancelled.subscribe(() => (cancelled += 1));
    const toggle = shadow(fixture).querySelector<HTMLButtonElement>('.constraint-toggle')!;
    toggle.click();
    await fixture.whenStable();
    const depth = shadow(fixture).querySelector<HTMLInputElement>('.constraint-details input')!;
    const escape = () =>
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
    depth.dispatchEvent(escape());
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(shadow(fixture).activeElement).toBe(toggle);
    expect(cancelled).toBe(0);
    toggle.dispatchEvent(escape());
    expect(cancelled).toBe(1);
  });

  describe('Escape and edits the table has not applied', () => {
    const ONTOLOGY = { type: 'ontology' as const, sourceAcronym: 'OBI', sourceSystem: 'bioportal' };
    const SET = {
      constraints: [
        { sourceType: 'ontology-branch', sourceId: 'NCIT', branchRootId: 'urn:root', branchRootName: 'Root' },
      ],
      actions: [],
    };
    const hostClosed = vi.fn();
    /** Closes on an Escape nothing has used, as the designer's dialogs do. */
    const hostKeydown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !event.defaultPrevented) hostClosed();
    };

    beforeEach(() => {
      hostClosed.mockClear();
      document.addEventListener('keydown', hostKeydown);
    });
    afterEach(() => document.removeEventListener('keydown', hostKeydown));

    async function openTable(inputs: Readonly<Record<string, unknown>> = {}) {
      const fixture = createPicker();
      fixture.componentRef.setInput('constraintSet', SET);
      for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
      await fixture.whenStable();
      const cancelled = vi.fn();
      fixture.componentInstance.cancelled.subscribe(cancelled);
      const press = (selector: string, init: KeyboardEventInit = {}): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          composed: true,
          cancelable: true,
          ...init,
        });
        shadow(fixture).querySelector<HTMLElement>(selector)!.dispatchEvent(event);
        return event;
      };
      return { fixture, picker: fixture.componentInstance, cancelled, press };
    }

    it('keeps an added constraint, and neither cancels nor lets the host close', async () => {
      const { fixture, picker, cancelled, press } = await openTable();
      picker['choose'](ONTOLOGY);
      await fixture.whenStable();
      for (let i = 0; i < 2; i++) expect(press('input[type=search]').defaultPrevented).toBe(true);
      expect(cancelled).not.toHaveBeenCalled();
      expect(hostClosed).not.toHaveBeenCalled();
      expect(picker['draft']().constraints).toHaveLength(2);
    });

    it('keeps a removal made with the pointer, which Cancel still discards', async () => {
      const { fixture, cancelled, press } = await openTable();
      shadow(fixture).querySelector<HTMLButtonElement>('.constraint-row-actions button')!.click();
      await fixture.whenStable();
      press('input[type=search]');
      expect(cancelled).not.toHaveBeenCalled();
      shadow(fixture).querySelector<HTMLButtonElement>('footer.actions button')!.click();
      expect(cancelled).toHaveBeenCalledOnce();
    });

    it('leaves a table nobody edited, and one edited back to what the host gave', async () => {
      const { fixture, picker, cancelled, press } = await openTable();
      press('input[type=search]');
      expect(cancelled).toHaveBeenCalledOnce();
      expect(fixture.nativeElement.hasAttribute('cetp-pending')).toBe(false);
      picker['choose'](ONTOLOGY);
      await fixture.whenStable();
      expect(fixture.nativeElement.hasAttribute('cetp-pending')).toBe(true);
      picker['removeConstraint'](1);
      await fixture.whenStable();
      expect(fixture.nativeElement.hasAttribute('cetp-pending')).toBe(false);
      press('input[type=search]');
      expect(cancelled).toHaveBeenCalledTimes(2);
    });

    it('leaves once the host replaces the set the edits were made to', async () => {
      const { fixture, picker, cancelled, press } = await openTable();
      picker['choose'](ONTOLOGY);
      fixture.componentRef.setInput('constraintSet', { constraints: [], actions: [] });
      await fixture.whenStable();
      press('input[type=search]');
      expect(cancelled).toHaveBeenCalledOnce();
    });

    it('closes an open constraint first, then keeps the edits', async () => {
      const { fixture, picker, cancelled, press } = await openTable();
      picker['choose'](ONTOLOGY);
      await fixture.whenStable();
      const toggle = shadow(fixture).querySelector<HTMLButtonElement>('.constraint-toggle')!;
      toggle.click();
      await fixture.whenStable();
      press('.constraint-details input');
      await fixture.whenStable();
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(shadow(fixture).activeElement).toBe(toggle);
      press('.constraint-toggle');
      expect(shadow(fixture).activeElement).toBe(toggle);
      expect(cancelled).not.toHaveBeenCalled();
      expect(picker['draft']().constraints).toHaveLength(2);
    });

    it('keeps a composing Escape from the host and leaves its default to the input method', async () => {
      const { fixture, picker, cancelled, press } = await openTable();
      picker['choose'](ONTOLOGY);
      await fixture.whenStable();
      expect(press('input[type=search]', { isComposing: true }).defaultPrevented).toBe(false);
      expect(cancelled).not.toHaveBeenCalled();
      expect(hostClosed).not.toHaveBeenCalled();
    });

    it('still leaves an inline table, which has emitted its edits, and a term only highlighted', async () => {
      const inline = await openTable({ inline: true });
      inline.picker['choose'](ONTOLOGY);
      await inline.fixture.whenStable();
      inline.press('input[type=search]');
      expect(inline.cancelled).toHaveBeenCalledOnce();

      const single = await openTable({ selectionMode: 'term' });
      single.picker['setPick'](at(client.response.results.class!.collection, 0));
      await single.fixture.whenStable();
      single.press('input[type=search]');
      expect(single.cancelled).toHaveBeenCalledOnce();
    });
  });

  it('marks a refused depth invalid and describes it with the message under the table', async () => {
    const fixture = createPicker();
    const branch = {
      sourceType: 'ontology-branch',
      sourceId: 'NCIT',
      branchRootId: 'urn:root',
      branchRootName: 'Root',
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [branch, { ...branch, branchRootId: 'urn:other', searchDepth: -1 }],
      actions: [],
    });
    await fixture.whenStable();
    shadow(fixture)
      .querySelectorAll<HTMLButtonElement>('.constraint-toggle')
      .forEach((button) => button.click());
    await fixture.whenStable();
    const depths = shadow(fixture).querySelectorAll<HTMLInputElement>('.constraint-details input');
    const first = at(depths, 0);
    const second = at(depths, 1);
    const message = shadow(fixture).querySelector('#cetp-draft-error');
    expect(message?.textContent).toBeTruthy();
    expect(second.getAttribute('aria-invalid')).toBe('true');
    expect(second.getAttribute('aria-describedby')).toBe('depth-hint-1 cetp-draft-error');
    expect(first.hasAttribute('aria-invalid')).toBe(false);
    expect(first.getAttribute('aria-describedby')).toBe('depth-hint-0');
  });

  it('says what the table gained and lost, which the table shows without saying', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [],
      actions: [{ action: 'delete', termUri: 'urn:old', sourceUri: 'urn:root', source: 'NCIT', type: 'OntologyClass' }],
    });
    await fixture.whenStable();
    const picker = fixture.componentInstance as unknown as {
      choose(hit: unknown): void;
      removeConstraint(i: number): void;
      removeAction(i: number): void;
      announcement(): readonly { text: string }[];
    };
    const said = () =>
      picker
        .announcement()
        .map((part) => part.text)
        .join('');
    picker.choose({
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'NCIT',
      termIri: 'http://ncit/Melanoma',
      termLabel: 'Melanoma',
    });
    expect(said()).toBe('Added Melanoma.');
    picker.removeConstraint(0);
    expect(said()).toBe('Removed Melanoma.');
    picker.removeAction(0);
    expect(said()).toBe('Removed action 1.');
  });

  it('sets each term name the server wrote in its own direction', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const titles = [...shadow(fixture).querySelectorAll('.rowhead .title')];
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.map((title) => title.getAttribute('dir'))).toEqual(titles.map(() => 'auto'));
  });

  it('asks nothing again when a host assigns an equal copy of its sources or term types', async () => {
    const fixture = createPicker();
    const searches = vi.spyOn(client, 'search');
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NCIT' }]);
    fixture.componentRef.setInput('termTypes', ['class', 'ontology']);
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    const asked = searches.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NCIT' }]);
    fixture.componentRef.setInput('termTypes', ['class', 'ontology']);
    await fixture.whenStable();
    await settle();
    expect(searches.mock.calls.length).toBe(asked);
  });

  it("keeps a row's open details with that row when a row above it is removed", async () => {
    const fixture = createPicker();
    const branch = {
      sourceType: 'ontology-branch',
      sourceId: 'NCIT',
      branchRootId: 'urn:root',
      branchRootName: 'Root',
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [branch, { ...branch, branchRootId: 'urn:other', branchRootName: 'Other' }],
      actions: [],
    });
    await fixture.whenStable();
    const details = () => [...shadow(fixture).querySelectorAll<HTMLButtonElement>('.constraint-toggle')];
    at(details(), 1).click();
    (fixture.componentInstance as unknown as { removeConstraint(index: number): void }).removeConstraint(0);
    await fixture.whenStable();
    expect(
      details().map((row) => [
        row.querySelector('.constraint-label')?.textContent?.trim(),
        row.getAttribute('aria-expanded') === 'true',
      ]),
    ).toEqual([['Other', true]]);
  });

  it('keeps apart two rows naming one branch at two depths, and each keeps its details through an edit', async () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fixture = createPicker();
    const branch = {
      sourceType: 'ontology-branch',
      sourceId: 'NCIT',
      branchRootId: 'urn:root',
      branchRootName: 'Root',
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [
        { ...branch, searchDepth: 1 },
        { ...branch, searchDepth: 3 },
      ],
      actions: [],
    });
    await fixture.whenStable();
    const details = () => [...shadow(fixture).querySelectorAll<HTMLButtonElement>('.constraint-toggle')];
    const state = () =>
      details().map((row) => [
        row.closest('tr')?.nextElementSibling?.querySelector('input')?.value,
        row.getAttribute('aria-expanded') === 'true',
      ]);
    at(details(), 1).click();
    (
      fixture.componentInstance as unknown as { updateBranchDepth(index: number, depth: number): void }
    ).updateBranchDepth(0, 2);
    await fixture.whenStable();
    expect(state()).toEqual([
      [undefined, false],
      ['3', true],
    ]);
    (
      fixture.componentInstance as unknown as { updateBranchDepth(index: number, depth: number): void }
    ).updateBranchDepth(1, 4);
    await fixture.whenStable();
    expect(state()).toEqual([
      [undefined, false],
      ['4', true],
    ]);
    expect(warnings.mock.calls.flat().join(' ')).not.toContain('NG0955');
  });

  it('keeps apart two rows naming one property of two kinds when the set is given again', async () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fixture = createPicker();
    const property = { sourceType: 'ontology-property', ontologyId: 'RO', sourceId: 'urn:part', sourceName: 'part of' };
    const object = { ...property, propertyKind: 'object' };
    const annotation = { ...property, propertyKind: 'annotation' };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', { constraints: [object, annotation], actions: [] });
    await fixture.whenStable();
    // Angular checks the keys when it matches a list against the rows it shows, so the set changes.
    fixture.componentRef.setInput('constraintSet', { constraints: [annotation, object], actions: [] });
    await fixture.whenStable();
    expect(shadow(fixture).querySelectorAll('cetp-constraint-table .constraint-toggle')).toHaveLength(2);
    expect(warnings.mock.calls.flat().join(' ')).not.toContain('NG0955');
  });

  it('reads a stored version of "latest" as the latest release, not as a pin', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [{ sourceType: 'ontology', ontologyId: 'NCIT', version: 'latest' }],
      actions: [],
    });
    await fixture.whenStable();
    const cell = shadow(fixture).querySelector('cetp-constraint-table td:nth-child(2) small');
    expect(cell?.textContent).toContain('latest');
    expect(cell?.textContent).not.toContain('pinned');
  });

  it('names its tab list, and leaves no tab panel where no tab names one', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const root = shadow(fixture);
    expect(root.querySelector('nav.tabs')?.getAttribute('aria-label')).toBe('Result kinds');
    const panel = () => root.querySelector('#cetp-results');
    expect(panel()?.getAttribute('role')).toBe('tabpanel');
    expect(panel()?.getAttribute('aria-labelledby')).toBe('cetp-tab-class');
    fixture.componentRef.setInput('termTypes', []);
    await fixture.whenStable();
    expect(panel()?.hasAttribute('role')).toBe(false);
    expect(panel()?.hasAttribute('aria-labelledby')).toBe(false);
  });

  it('assembles and applies a set while targeted changes preserve unrelated entries and actions', async () => {
    const fixture = createPicker();
    const action = {
      action: 'delete',
      termUri: 'urn:old',
      sourceUri: 'urn:branch',
      source: 'DOID',
      type: 'OntologyClass' as const,
    };
    const seed = {
      constraints: [
        {
          sourceType: 'ontology' as const,
          ontologyId: 'DOID',
          ontologyName: 'Disease',
          uri: 'urn:doid',
          version: { id: 'old' },
        },
      ],
      actions: [action],
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', seed);
    await fixture.whenStable();
    const emitted = vi.fn();
    const single = vi.fn();
    fixture.componentInstance.constraintsSelected.subscribe(emitted);
    fixture.componentInstance.selected.subscribe(single);
    const picker = fixture.componentInstance as unknown as {
      choose(hit: unknown): void;
      removeConstraint(i: number): void;
      applyConstraints(): void;
      draft(): typeof seed;
    };
    picker.choose({ type: 'ontology', sourceAcronym: 'NCIT', sourceSystem: 'bioportal' });
    picker.choose({
      type: 'branch',
      sourceAcronym: 'NCIT',
      sourceSystem: 'bioportal',
      termBaseIri: 'urn:root',
      termBaseLabel: 'Root',
    });
    expect(picker.draft().constraints).toHaveLength(3);
    expect(picker.draft().constraints[0]).toEqual(seed.constraints[0]);
    picker.removeConstraint(2);
    expect(picker.draft().constraints).toHaveLength(2);
    expect(picker.draft().actions).toEqual([action]);
    expect(seed.constraints).toHaveLength(1);
    expect(single).not.toHaveBeenCalled();
    expect(emitted).not.toHaveBeenCalled();
    picker.applyConstraints();
    expect(emitted).toHaveBeenCalledWith(picker.draft());
  });

  it('takes a constraint set a framework wrapped in a reactive Proxy, and applies a plain one', async () => {
    const seed = {
      constraints: [{ sourceType: 'ontology' as const, ontologyId: 'DOID', ontologyName: 'Disease' }],
      actions: [],
    };
    // As Vue's reactive() and Svelte's $state wrap a host's data: every object read through one.
    const reactive = <T extends object>(target: T): T =>
      new Proxy(target, {
        get: (object, key, receiver) => {
          const value: unknown = Reflect.get(object, key, receiver);
          return value !== null && typeof value === 'object' ? reactive(value) : value;
        },
      });
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', reactive(seed));
    await fixture.whenStable();
    expect(shadow(fixture).textContent).toContain('Disease');
    const emitted = vi.fn();
    fixture.componentInstance.constraintsSelected.subscribe(emitted);
    (fixture.componentInstance as unknown as { applyConstraints(): void }).applyConstraints();
    expect(emitted).toHaveBeenCalledWith(seed);
  });

  it('applies a stored ontology with its service address unchanged, and a new one with none', async () => {
    const stored = {
      sourceType: 'ontology' as const,
      ontologyId: 'DOID',
      ontologyName: 'Human Disease Ontology',
      uri: 'https://data.bioontology.org/ontologies/DOID',
    };
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', { constraints: [stored], actions: [] });
    await fixture.whenStable();
    const emitted = vi.fn();
    fixture.componentInstance.constraintsSelected.subscribe(emitted);
    const picker = fixture.componentInstance as unknown as { choose(hit: unknown): void; applyConstraints(): void };
    picker.choose({ type: 'ontology', sourceAcronym: 'NCIT', sourceSystem: 'bioportal' });
    picker.applyConstraints();
    expect(emitted).toHaveBeenCalledWith({
      constraints: [
        stored,
        {
          sourceType: 'ontology',
          sourceId: 'NCIT',
          ontologyId: 'NCIT',
          ontologyName: 'NCIT',
          sourceSystem: 'bioportal',
        },
      ],
      actions: [],
    });
  });

  it('keeps a browsed term’s own links without inheriting the parent’s links', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', { constraints: [], actions: [] });
    await fixture.whenStable();
    const links = { landingPage: 'https://example.org/child', icon: 'https://example.org/child.svg' };
    const tree = {
      sourceAcronym: 'NCIT',
      termIri: 'urn:root',
      termLabel: 'Root',
      childCount: 2,
      descendantCount: 2,
      links: { landingPage: 'https://example.org/root' },
      children: [
        { termIri: 'urn:child', termLabel: 'Child', hasChildren: false, descendantCount: 0, links },
        { termIri: 'urn:other', termLabel: 'Other', hasChildren: false, descendantCount: 0 },
      ],
    };
    const rows = hierarchyRows(tree, 'NCIT', new Map(), new Set(['urn:root']), (iri) => iri);
    const picker = fixture.componentInstance as unknown as {
      chooseNode(hit: unknown, row: unknown): void;
      draft(): { constraints: { sourceId: string; links?: unknown }[] };
    };
    const hit = { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'NCIT' };
    picker.chooseNode(hit, rows[1]);
    picker.chooseNode(hit, rows[2]);
    expect(picker.draft().constraints[0]).toMatchObject({ sourceId: 'urn:child', links });
    expect(at(picker.draft().constraints, 1).sourceId).toBe('urn:other');
    expect(at(picker.draft().constraints, 1).links).toBeUndefined();
  });

  it('authors exclusions and term positions separately from constraint order', async () => {
    const fixture = createPicker();
    const seed = {
      constraints: [
        {
          sourceType: 'ontology-branch' as const,
          sourceId: 'NCIT',
          branchRootId: 'urn:root',
          branchRootName: 'Root',
          searchDepth: 0,
        },
      ],
      actions: [
        {
          action: 'delete' as const,
          termUri: 'urn:term',
          sourceUri: 'urn:root',
          source: 'NCIT',
          type: 'OntologyClass' as const,
        },
        {
          action: 'delete' as const,
          termUri: 'urn:another',
          sourceUri: 'urn:root',
          source: 'NCIT',
          type: 'OntologyClass' as const,
        },
      ],
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', seed);
    await fixture.whenStable();
    const picker = fixture.componentInstance as unknown as {
      removeAction(i: number): void;
      draft(): { constraints: unknown[]; actions: unknown[] };
    };
    picker.removeAction(0);
    expect(picker.draft().actions).toEqual([
      { action: 'delete', termUri: 'urn:another', sourceUri: 'urn:root', source: 'NCIT', type: 'OntologyClass' },
    ]);
    expect(picker.draft().constraints).toEqual(seed.constraints);
  });

  it('searches distinct version pins of the same vocabulary without conflating them', async () => {
    const fixture = createPicker();
    const sources = [
      { sourceAcronym: 'NCIT', version: { id: 'old' } },
      { sourceAcronym: 'NCIT', version: { id: 'new' } },
    ];
    fixture.componentRef.setInput('selectionMode', 'term');
    fixture.componentRef.setInput('sources', sources);
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    expect(client.lastQuery?.sources).toEqual([sources[0]]);
    const select = shadow(fixture).querySelector('select')!;
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    await settle();
    expect(client.lastQuery?.sources).toEqual([sources[1]]);
  });
  it('rejects duplicate table additions and edits while retaining distinct sources and releases', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraints');
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    const term = {
      type: 'class' as const,
      sourceSystem: 'bioportal',
      sourceAcronym: 'NCIT',
      termIri: 'urn:dog',
      termLabel: 'Dog',
      obsolete: false,
      termType: 'class' as const,
      hasChildren: false,
      descendantCount: 0,
    };
    picker['choose'](term);
    picker['choose']({ ...term, termLabel: 'Another label' });
    expect(picker['draft']().constraints).toHaveLength(1);
    expect(picker['selectionError']()).toContain('already in the table');
    picker['choose']({ ...term, sourceAcronym: 'BERO' });
    expect(picker['draft']().constraints).toHaveLength(2);
    picker['choose'](term);
    expect(picker['draft']().constraints).toHaveLength(2);
    expect(picker['draft']().constraints[1]).toMatchObject({ ontologyId: 'BERO' });
    picker['setPins'](new Map([['NCIT', { id: 'another-release' }]]));
    // A pinned term must first be verified in that release.
    picker['hierarchies'].set(
      new Map([
        [
          `${picker['keyOf'](term)}\u0000another-release`,
          {
            kind: 'found',
            hierarchy: {
              sourceAcronym: 'NCIT',
              termIri: term.termIri,
              termLabel: 'Dog',
              childCount: 0,
              descendantCount: 0,
            },
          },
        ],
      ]),
    );
    picker['choose'](term);
    expect(picker['draft']().constraints).toHaveLength(3);
  });

  it('restricts multiple enabled types and rejects a mixed selection beyond the shared limit until removal', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('termTypes', ['ontology', 'property']);
    fixture.componentRef.setInput('maximumTerms', 2);
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    expect([...shadow(fixture).querySelectorAll('.tab')].map((tab) => tab.textContent?.trim())).toEqual([
      'Ontologies',
      'Properties',
    ]);
    const ontology = { type: 'ontology' as const, sourceAcronym: 'RO', sourceSystem: 'bioportal' };
    const property = {
      type: 'property' as const,
      sourceAcronym: 'RO',
      sourceSystem: 'bioportal',
      termIri: 'urn:part',
      termLabel: 'part of',
      propertyKind: 'object' as const,
      versionId: 'release-one',
      obsolete: false,
      hasChildren: true,
    };
    picker['choose'](ontology);
    picker['choose'](property);
    picker['choose']({ ...ontology, sourceAcronym: 'OBI' });
    fixture.detectChanges();
    expect(picker['draft']().constraints).toHaveLength(2);
    expect(shadow(fixture).textContent).toContain('Remove an entry from the table');
    expect(picker['draft']().constraints[1]).toMatchObject({
      sourceType: 'ontology-property',
      propertyKind: 'object',
      version: { id: 'release-one' },
    });
    picker['removeConstraint'](0);
    picker['choose']({ ...ontology, sourceAcronym: 'OBI' });
    expect(picker['draft']().constraints).toHaveLength(2);
    expect(picker['selectionError']()).toBeNull();
    fixture.componentRef.setInput('termTypes', ['property']);
    await fixture.whenStable();
    picker['removeConstraint'](1);
    picker['choose'](ontology);
    expect(picker['draft']().constraints).toHaveLength(1);
    expect(picker['activeTab']()).toBe('property');
  });

  it('blames a row whose links it cannot read on that row, and still adds to the table', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('constraintSet', {
      constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', links: { icon: 'bioportal' } }],
      actions: [],
    });
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    expect(picker['draftError']()).toEqual({ key: 'errors.invalidConstraint', params: { number: 1 } });
    picker['choose']({ type: 'ontology', sourceAcronym: 'OBI', sourceSystem: 'bioportal' });
    expect(picker['draft']().constraints).toHaveLength(2);
    const applied = vi.fn();
    picker.constraintsSelected.subscribe(applied);
    picker['applyConstraints']();
    expect(applied).not.toHaveBeenCalled();
    picker['removeConstraint'](0);
    picker['applyConstraints']();
    expect(applied).toHaveBeenCalledOnce();
  });

  it('records the date and declared version of the release a property was chosen at', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('termTypes', ['property']);
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    const property = {
      type: 'property' as const,
      sourceAcronym: 'RO',
      sourceSystem: 'bioportal',
      termIri: 'urn:part',
      termLabel: 'part of',
      propertyKind: 'object' as const,
      versionId: 'release-one',
      obsolete: false,
      hasChildren: false,
    };
    picker['noteReleases'](property, [
      { id: 'release-two', effectiveDate: '2026-11-01' },
      { id: 'release-one', effectiveDate: '2026-01-02', declaredVersion: '2026-01' },
    ]);
    picker['choose'](property);
    expect(picker['draft']().constraints[0]?.version).toEqual({
      id: 'release-one',
      effectiveDate: '2026-01-02',
      declaredVersion: '2026-01',
    });
    // A release the panel did not read is recorded by its hash alone.
    picker['choose']({ ...property, termIri: 'urn:has-part', versionId: 'release-three' });
    expect(picker['draft']().constraints[1]?.version).toEqual({ id: 'release-three' });
  });

  it('emits the labels of a pinned source with the pin, as the selection shows them', async () => {
    client.response = {
      ...client.response,
      sources: [
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          served: 'local',
          pinnable: true,
          version: { id: 'pin', effectiveDate: '2025-03-04', declaredVersion: '25.03d' },
        },
      ],
    };
    const fixture = createPicker();
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('sources', [{ sourceAcronym: 'NCIT', version: { id: 'pin' } }]);
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    const selected = vi.fn();
    picker.selected.subscribe(selected);
    const ontology = { type: 'ontology' as const, sourceAcronym: 'NCIT', sourceSystem: 'bioportal' };
    picker['setPick'](ontology);
    expect(picker['selection']()?.version).toBe('25.03d');
    picker['choose'](ontology);
    expect(selected).toHaveBeenCalledWith({
      ...ontology,
      version: { id: 'pin', effectiveDate: '2025-03-04', declaredVersion: '25.03d' },
    });
  });

  it("announces the author's edits to the draft, and not the drafts the host sets", async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    const changed = vi.fn();
    picker.constraintsChanged.subscribe(changed);
    fixture.componentRef.setInput('constraintSet', {
      constraints: [{ sourceType: 'ontology', ontologyId: 'DOID' }],
      actions: [],
    });
    await fixture.whenStable();
    fixture.componentRef.setInput('constraintSet', { constraints: [], actions: [] });
    await fixture.whenStable();
    expect(changed).not.toHaveBeenCalled();
    picker['choose']({ type: 'ontology', sourceAcronym: 'OBI', sourceSystem: 'bioportal' });
    expect(changed).toHaveBeenCalledOnce();
    picker['removeConstraint'](0);
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('reads a mode it does not know as the default, and never shows the table in term mode', async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    for (const mode of ['invalid', null, undefined, 3]) {
      fixture.componentRef.setInput('selectionMode', mode);
      await fixture.whenStable();
      expect(picker.selectionMode()).toBe('constraints');
      expect(picker['tableMode']()).toBe(true);
    }
    fixture.componentRef.setInput('selectionMode', 'term');
    fixture.componentRef.setInput('termTypes', ['class']);
    fixture.componentRef.setInput('maximumTerms', 2);
    await fixture.whenStable();
    expect(picker['tableMode']()).toBe(false);
    fixture.componentRef.setInput('selectionMode', 'constraint');
    await fixture.whenStable();
    expect(picker['tableMode']()).toBe(true);
  });

  it('states a maximum the host got wrong once, without also faulting the draft against it', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('constraintSet', {
      constraints: [{ sourceType: 'ontology', ontologyId: 'DOID' }],
      actions: [],
    });
    fixture.componentRef.setInput('maximumTerms', 0);
    await fixture.whenStable();
    expect(fixture.componentInstance['configurationError']()).toEqual({ key: 'errors.maximumTerms' });
    expect(fixture.componentInstance['draftError']()).toBeNull();
    expect(shadow(fixture).querySelectorAll('[role="alert"]')).toHaveLength(1);
  });

  it('defaults to an unlimited table and retains over-limit initial entries for the author to remove', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    const picker = fixture.componentInstance;
    for (let i = 0; i < 30; i++)
      picker['choose']({ type: 'ontology', sourceAcronym: `O${i}`, sourceSystem: 'bioportal' });
    expect(picker['draft']().constraints).toHaveLength(30);
    const applied = vi.fn();
    picker.constraintsSelected.subscribe(applied);
    fixture.componentRef.setInput('maximumTerms', 1);
    await fixture.whenStable();
    picker['applyConstraints']();
    expect(applied).not.toHaveBeenCalled();
    expect(picker['draft']().constraints).toHaveLength(30);
    fixture.componentRef.setInput('maximumTerms', undefined);
    await fixture.whenStable();
    picker['applyConstraints']();
    expect(applied).toHaveBeenCalledOnce();
    fixture.componentRef.setInput('termTypes', []);
    await fixture.whenStable();
    expect(picker['tabs']()).toEqual([]);
  });

  it('refuses a terminology base it cannot address, fails closed when unset, and emits diagnostics', async () => {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    const diagnostics: Array<{ severity: string; code: string; message: string }> = [];
    fixture.componentInstance.diagnostic.subscribe((event) => diagnostics.push(event));
    fixture.componentRef.setInput('terminologyBaseUrl', 'javascript:alert(1)');
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    const picker = fixture.componentInstance;
    expect(picker['configurationError']()).toEqual({ key: 'errors.terminologyBaseUrl' });
    expect(client.lastQuery).toBeNull();
    expect(diagnostics.at(-1)).toMatchObject({ severity: 'error', code: 'errors.terminologyBaseUrl' });
    // Unset by a host that assigns `undefined`, the picker fails closed without contacting the host origin.
    fixture.componentRef.setInput('terminologyBaseUrl', undefined);
    await fixture.whenStable();
    await settle();
    expect(picker['configurationError']()).toBeNull();
    expect(client.lastQuery).toBeNull();
    expect(picker['error']()).toEqual({ key: 'errors.terminologyNotConfigured' });
    expect(diagnostics.at(-1)).toMatchObject({ severity: 'warning', code: 'errors.terminologyNotConfigured' });
    // Explicitly opting into the same-origin proxy ("/") resumes searching.
    fixture.componentRef.setInput('terminologyBaseUrl', '/');
    await fixture.whenStable();
    await settle();
    expect(client.lastQuery?.query).toBe('melanoma');
  });

  it('exposes a unified validationReport shape via currentValidationReport', async () => {
    const fixture = createPicker();
    await fixture.whenStable();
    expect(fixture.componentInstance.currentValidationReport).toEqual({ valid: true, issues: [] });
    fixture.componentRef.setInput('constraintSet', null as never);
    await fixture.whenStable();
    expect(fixture.componentInstance.currentValidationReport.valid).toBe(false);
    expect(fixture.componentInstance.currentValidationReport.issues.length).toBeGreaterThan(0);
  });

  it('reads a removed query attribute as no query rather than failing', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('query', 'melanoma');
    await fixture.whenStable();
    await settle();
    const picker = fixture.componentInstance;
    expect(picker['response']()).not.toBeNull();
    fixture.componentRef.setInput('query', null);
    await fixture.whenStable();
    await settle();
    expect(picker['text']()).toBe('');
    expect(picker['response']()).toBeNull();
  });

  it('isolates selected emissions and host input arrays from in-place host mutation', async () => {
    const fixture = createPicker();
    const sources = [{ sourceAcronym: 'DOID', version: { id: 'v1' } }];
    const termTypes: ('class' | 'branch')[] = ['class'];
    fixture.componentRef.setInput('selectionMode', 'constraint');
    fixture.componentRef.setInput('sources', sources);
    fixture.componentRef.setInput('termTypes', termTypes);
    await fixture.whenStable();
    // Mutating the host's own arrays after assignment must not corrupt the picker's inputs.
    sources[0]!.sourceAcronym = 'MUTATED';
    sources[0]!.version!.id = 'v2';
    termTypes.push('branch');
    const picker = fixture.componentInstance;
    expect(picker['sources']()[0]).toEqual({ sourceAcronym: 'DOID', version: { id: 'v1' } });
    expect(picker['termTypes']()).toEqual(['class']);

    // Mutating the payload received from `selected` must not mutate internal response hits.
    const singleFixture = createPicker();
    singleFixture.componentRef.setInput('selectionMode', 'constraint');
    const received: unknown[] = [];
    singleFixture.componentInstance.selected.subscribe((detail) => received.push(detail));
    singleFixture.componentRef.setInput('query', 'melanoma');
    await singleFixture.whenStable();
    await settle();
    const hit = singleFixture.componentInstance['response']()!.results.class!.collection[0]!;
    singleFixture.componentInstance['choose'](hit);
    const emitted = received[0] as { termLabel: string; matchedLabels?: { label: string }[] };
    emitted.termLabel = 'MUTATED';
    expect((hit as { termLabel: string }).termLabel).not.toBe('MUTATED');
  });

  it('counts graphemes and CEDAR blankness for the corpus-wide minimum query length', async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    // NFD "éa" (3 UTF-16 code units, 2 graphemes) must be refused just like NFC "éa".
    fixture.componentRef.setInput('query', 'e\u0301a');
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r, 950));
    expect(client.lastQuery).toBeNull();
    expect(picker['error']()).toEqual({ key: 'errors.corpusQueryTooShort.many', params: { count: 3 } });
    // Control-separator characters are blank under TextPolicy and must not dispatch a search.
    fixture.componentRef.setInput('query', '\u001c\u001d\u001e');
    await fixture.whenStable();
    await settle();
    expect(client.lastQuery).toBeNull();
  });

  it('keeps coded-label groups distinct from uncoded groups sharing the same display title', async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    client.response = {
      query: 'hiv',
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
      results: {
        class: {
          totalCount: 2,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [
            {
              type: 'class',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termIri: 'urn:code',
              termType: 'class',
              termLabel: '6188',
              matchedLabels: [{ label: 'HIV disease', language: 'en' }],
              obsolete: false,
              hasChildren: false,
              descendantCount: 0,
            },
            {
              type: 'class',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termIri: 'urn:named',
              termType: 'class',
              termLabel: 'HIV disease',
              obsolete: false,
              hasChildren: false,
              descendantCount: 0,
            },
          ],
        },
      },
    };
    fixture.componentRef.setInput('query', 'hiv');
    await fixture.whenStable();
    await settle();
    const groups = picker['labelGroups']();
    expect(groups).toHaveLength(2);
    expect(groups[0]!.label).toBe('HIV disease');
    expect(groups[1]!.label).toBe('HIV disease');
    expect(groups[0]!.key).not.toBe(groups[1]!.key);
  });

  it('cancels the narrowing show timer when destroyed before it fires', async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    const addSpy = vi.spyOn(document, 'addEventListener');
    void picker['openNarrowing']();
    fixture.destroy();
    await new Promise((r) => setTimeout(r, 20));
    expect(addSpy.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(0);
    addSpy.mockRestore();
  });

  it('chooses the stepped property release when double-clicking a marked property row', async () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('termTypes', ['property']);
    const picker = fixture.componentInstance;
    const initial = {
      type: 'property' as const,
      sourceSystem: 'bioportal',
      sourceAcronym: 'RO',
      versionId: 'v-initial',
      termIri: 'urn:part_of',
      termLabel: 'part of',
      propertyKind: 'object' as const,
      obsolete: false,
      hasChildren: false,
    };
    const stepped = { ...initial, versionId: 'v-older' };
    picker['marked'].set(initial);
    picker['setPick'](stepped);
    picker['choosePropertyRow'](initial);
    expect(picker['draft']().constraints[0]?.version?.id).toBe('v-older');
  });

  it('coerces numeric maximumTerms HTML attributes while rejecting non-numeric strings', () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;

    fixture.componentRef.setInput('maximumTerms', '5');
    expect(picker.maximumTerms()).toBe(5);
    expect(picker['configurationError']()).toBeNull();

    fixture.componentRef.setInput('maximumTerms', '');
    expect(picker.maximumTerms()).toBeUndefined();
    expect(picker['configurationError']()).toBeNull();

    fixture.componentRef.setInput('maximumTerms', 'nope');
    expect(picker['configurationError']()).not.toBeNull();
  });

  it('hides the modal footer and emits constraintsSelected live in inline mode', () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('inline', true);
    fixture.componentRef.setInput('constraintSet', {
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Human Disease Ontology',
          sourceSystem: 'bioportal',
        },
      ],
      actions: [],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement.shadowRoot as ShadowRoot;
    expect(root.querySelector('footer.actions')).toBeNull();

    const selected: unknown[] = [];
    const sub = fixture.componentInstance.constraintsSelected.subscribe((set) => selected.push(set));
    fixture.componentInstance['updateSourceExclusions'](0, ['https://example.org/excluded/1']);
    expect(selected).toHaveLength(1);
    expect((selected[0] as { constraints: Array<{ exclusions?: string[] }> }).constraints[0]?.exclusions).toEqual([
      'https://example.org/excluded/1',
    ]);

    fixture.componentInstance['updateSourceExclusions'](0, []);
    expect(selected).toHaveLength(2);
    expect(
      (selected[1] as { constraints: Array<{ exclusions?: string[] }> }).constraints[0]?.exclusions,
    ).toBeUndefined();
    sub.unsubscribe();
  });

  it('shows only the read-only constraint table in readOnly mode without requiring terminologyBaseUrl', () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('terminologyBaseUrl', null);
    fixture.componentRef.setInput('readOnly', true);
    fixture.componentRef.setInput('constraintSet', {
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Human Disease Ontology',
          sourceSystem: 'bioportal',
          exclusions: ['https://example.org/excluded/1'],
        },
      ],
      actions: [],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement.shadowRoot as ShadowRoot;
    expect(fixture.componentInstance['configurationError']()).toBeNull();
    expect(root.querySelector('section.picker')).toBeNull();
    expect(root.querySelector('footer.actions')).toBeNull();
    const table = root.querySelector('cetp-constraint-table') as HTMLElement;
    expect(table).not.toBeNull();
    expect(table.querySelector('.constraint-row-actions')).toBeNull();
    expect(table.textContent).toContain('1 excluded');

    const toggle = table.querySelector('button.constraint-toggle') as HTMLButtonElement;
    toggle.click();
    fixture.detectChanges();
    expect(table.textContent).toContain('https://example.org/excluded/1');
    expect(table.querySelector('.exclusion-add')).toBeNull();
    expect(table.querySelector('.exclusion-remove')).toBeNull();
  });

  it('adds and removes per-source exclusions from the constraint table details panel', () => {
    const fixture = createPicker();
    fixture.componentRef.setInput('inline', true);
    fixture.componentRef.setInput('constraintSet', {
      constraints: [
        {
          sourceType: 'ontology',
          ontologyId: 'DOID',
          ontologyName: 'Human Disease Ontology',
          sourceSystem: 'bioportal',
        },
      ],
      actions: [],
    });
    fixture.detectChanges();

    const root = fixture.nativeElement.shadowRoot as ShadowRoot;
    const table = root.querySelector('cetp-constraint-table') as HTMLElement;
    (table.querySelector('button.constraint-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();

    const input = table.querySelector('.exclusion-add input') as HTMLInputElement;
    const addBtn = table.querySelector('.exclusion-add button') as HTMLButtonElement;

    const type = (value: string) => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    type('not-an-iri');
    addBtn.click();
    fixture.detectChanges();
    expect(table.querySelector('.exclusion-error')?.textContent).toContain('valid absolute');

    type('https://example.org/term/excluded');
    addBtn.click();
    fixture.detectChanges();
    expect(input.value).toBe('');
    expect(table.querySelector('.exclusion-error')).toBeNull();
    expect(table.querySelectorAll('.exclusion-chip')).toHaveLength(1);
    expect(fixture.componentInstance['draft']().constraints[0]).toMatchObject({
      exclusions: ['https://example.org/term/excluded'],
    });

    (table.querySelector('.exclusion-remove') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(table.querySelectorAll('.exclusion-chip')).toHaveLength(0);
    expect(
      (fixture.componentInstance['draft']().constraints[0] as { exclusions?: string[] }).exclusions,
    ).toBeUndefined();
  });

  describe('an exclusion typed and not added', () => {
    const open = () => {
      const fixture = createPicker();
      const done = vi.fn();
      fixture.componentInstance.constraintsSelected.subscribe(done);
      fixture.componentRef.setInput('constraintSet', {
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Human Disease Ontology',
            sourceSystem: 'bioportal',
            exclusions: ['https://example.org/term/first'],
          },
        ],
        actions: [],
      });
      fixture.detectChanges();
      const root = fixture.nativeElement.shadowRoot as ShadowRoot;
      const toggle = () => {
        root.querySelector<HTMLButtonElement>('cetp-constraint-table button.constraint-toggle')!.click();
        fixture.detectChanges();
      };
      const box = () => root.querySelector<HTMLInputElement>('.exclusion-add input');
      const type = (value: string) => {
        box()!.value = value;
        box()!.dispatchEvent(new Event('input'));
        fixture.detectChanges();
      };
      const finish = () => {
        fixture.componentInstance['applyConstraints']();
        fixture.detectChanges();
      };
      toggle();
      return { fixture, root, done, toggle, box, type, finish };
    };

    it('is added when the author finishes, even with its row closed', () => {
      const { fixture, done, toggle, box, type, finish } = open();
      expect(fixture.componentInstance['hasUnappliedEdits']()).toBe(false);
      type('https://example.org/term/second');
      expect(fixture.componentInstance['hasUnappliedEdits']()).toBe(true);
      toggle();
      expect(box()).toBeNull();
      finish();
      expect(done).toHaveBeenCalledTimes(1);
      expect(done.mock.calls[0]![0].constraints[0].exclusions).toEqual([
        'https://example.org/term/first',
        'https://example.org/term/second',
      ]);
    });

    it('opens its row on the reason when it cannot be added, and nothing is sent', () => {
      const { root, done, toggle, box, type, finish } = open();
      type('asthma');
      toggle();
      finish();
      expect(done).not.toHaveBeenCalled();
      expect(box()?.value).toBe('asthma');
      expect(root.querySelector('.exclusion-error')?.textContent).toContain('valid absolute');
    });

    it('is let go when the row excludes it already', () => {
      const { done, box, type, finish } = open();
      type('https://example.org/term/first');
      finish();
      expect(done.mock.calls[0]![0].constraints[0].exclusions).toEqual(['https://example.org/term/first']);
      expect(box()?.value).toBe('');
    });
  });

  it('suppresses searches, closes narrowing, and leaves Escape uncancelled in read-only mode', async () => {
    vi.useFakeTimers();
    try {
      const fixture = createPicker();
      const searchSpy = vi.spyOn(client, 'search');
      fixture.componentRef.setInput('query', 'melanoma');
      fixture.componentRef.setInput('readOnly', true);
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(1000);
      expect(searchSpy).not.toHaveBeenCalled();

      const cancelled = vi.fn();
      fixture.componentInstance.cancelled.subscribe(cancelled);
      const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      fixture.nativeElement.dispatchEvent(escape);
      expect(cancelled).not.toHaveBeenCalled();
      expect(escape.defaultPrevented).toBe(false);

      // Switching back to editable and opening narrowing, then returning to readOnly closes narrowing.
      fixture.componentRef.setInput('readOnly', false);
      fixture.detectChanges();
      fixture.componentInstance['choosingNarrowing'].set(true);
      fixture.componentRef.setInput('readOnly', true);
      fixture.detectChanges();
      expect(fixture.componentInstance['choosingNarrowing']()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not restart an already in-flight candidate ranking when run finishes for the same query', async () => {
    let finishCandidates!: (response: SearchResponse) => void;
    let candidateCalls = 0;
    const fixture = createPicker();
    vi.spyOn(client, 'search').mockImplementation(async (query: SearchQuery) => {
      if (query.types?.length === 1 && query.types[0] === 'ontology') {
        candidateCalls++;
        return new Promise<SearchResponse>((resolve) => {
          finishCandidates = resolve;
        });
      }
      return {
        query: query.query,
        sources: [],
        results: { class: { totalCount: 0, countCapped: false, page: 1, pageSize: 25, collection: [] } },
      };
    });
    const picker = fixture.componentInstance;
    picker['text'].set('melanoma');
    picker['choosingNarrowing'].set(true);
    const loading = picker['loadCandidates']();
    expect(candidateCalls).toBe(1);

    await picker['run']('melanoma');
    expect(candidateCalls).toBe(1);

    finishCandidates({
      query: 'melanoma',
      sources: [],
      results: { ontology: { totalCount: 0, countCapped: false, page: 1, pageSize: 200, collection: [] } },
    });
    await loading;
  });

  it('does not commit chooseNode after the source release pin changes mid-flight', async () => {
    let finishHierarchy!: () => void;
    const pickerFixture = createPicker();
    const picker = pickerFixture.componentInstance;
    pickerFixture.componentRef.setInput('selectionMode', 'constraints');
    pickerFixture.detectChanges();
    await picker['run']('melanoma');

    const hit = {
      type: 'class' as const,
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termIri: 'urn:root',
      termLabel: 'Root',
      termType: 'class' as const,
      obsolete: false,
      hasChildren: true,
      descendantCount: 1,
    };
    const row = {
      key: 'DOID:urn:child',
      acronym: 'DOID',
      iri: 'urn:child',
      label: 'Child',
      depth: 1,
      self: false,
      onSpine: false,
      hasChildren: false,
      descendantCount: 0,
      open: false,
      loading: false,
      shown: 0,
      total: 0,
      position: 1,
      setSize: 1,
    };
    picker['setPins'](new Map([['DOID', { id: 'rev-1' }]]));
    vi.spyOn(picker as unknown as { readHierarchy(h: unknown): Promise<void> }, 'readHierarchy').mockImplementation(
      () => new Promise<void>((resolve) => (finishHierarchy = resolve)),
    );

    picker['chooseNode'](hit, row);
    // Unpin while the pinned-release verification is in flight.
    picker['setPins'](new Map());
    finishHierarchy();
    await Promise.resolve();
    await Promise.resolve();
    expect(picker['draft']().constraints).toHaveLength(0);
  });

  it('scopes obsolete warnings by ontology, release, and endpoint and handles duplicate row references', async () => {
    const fixture = createPicker();
    const picker = fixture.componentInstance;
    const sharedIri = 'http://purl.obolibrary.org/obo/DOID_1909';
    const pinnedOld = {
      sourceType: 'ontology-term' as const,
      sourceId: sharedIri,
      sourceName: 'Melanoma (old)',
      ontologyId: 'DOID',
      sourceSystem: 'bioportal',
      version: { id: 'rev-1' },
    };
    const pinnedNew = {
      sourceType: 'ontology-term' as const,
      sourceId: sharedIri,
      sourceName: 'Melanoma (new)',
      ontologyId: 'DOID',
      sourceSystem: 'bioportal',
      version: { id: 'rev-2' },
    };
    const otherOntology = {
      sourceType: 'ontology-term' as const,
      sourceId: sharedIri,
      sourceName: 'Melanoma (MONDO)',
      ontologyId: 'MONDO',
      sourceSystem: 'bioportal',
    };
    fixture.componentRef.setInput('selectionMode', 'constraints');
    fixture.componentRef.setInput('constraintSet', {
      constraints: [pinnedOld, pinnedNew, otherOntology],
      actions: [],
    });
    client.response = {
      query: 'melanoma',
      sources: [
        {
          served: 'local',
          pinnable: true,
          sourceSystem: 'bioportal',
          sourceAcronym: 'DOID',
          version: { id: 'rev-2' },
        },
      ],
      results: {
        class: {
          totalCount: 1,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [
            {
              type: 'class',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termIri: sharedIri,
              termLabel: 'Melanoma',
              termType: 'class',
              obsolete: true,
              hasChildren: false,
              descendantCount: 0,
            },
          ],
        },
      },
    };
    await picker['run']('melanoma');
    fixture.detectChanges();

    const warning = (fixture.nativeElement.shadowRoot as ShadowRoot).querySelector('.obsolete-warning');
    expect(warning?.textContent).toContain('Melanoma (new)');
    expect(warning?.textContent).not.toContain('Melanoma (old)');
    expect(warning?.textContent).not.toContain('Melanoma (MONDO)');

    // Duplicate object reference [pinnedOld, pinnedOld] renders without NG0955 duplicate track errors.
    fixture.componentRef.setInput('constraintSet', { constraints: [pinnedOld, pinnedOld], actions: [] });
    expect(() => fixture.detectChanges()).not.toThrow();
    const rows = (fixture.nativeElement.shadowRoot as ShadowRoot).querySelectorAll(
      'cetp-constraint-table tbody button.constraint-toggle',
    );
    expect(rows).toHaveLength(2);
  });

  it('uses the ontology source IRI for the ontology detail title attribute', async () => {
    const fixture = createPicker();
    client.response = {
      query: 'disease',
      sources: [
        {
          served: 'local',
          pinnable: true,
          sourceSystem: 'bioportal',
          sourceAcronym: 'DOID',
          sourceName: 'Human Disease Ontology',
          sourceIri: 'http://purl.obolibrary.org/obo/doid.owl',
        },
      ],
      results: {
        ontology: {
          totalCount: 1,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [
            {
              type: 'ontology',
              sourceSystem: 'bioportal',
              sourceAcronym: 'DOID',
              termCount: 1000,
            },
          ],
        },
      },
    };
    const picker = fixture.componentInstance;
    fixture.componentRef.setInput('termTypes', ['ontology']);
    await picker['run']('disease');
    picker['mark'](picker['ontologies']()[0]!);
    fixture.detectChanges();

    const iriCell = (fixture.nativeElement.shadowRoot as ShadowRoot).querySelector('.selection-detail dd.iri');
    expect(iriCell?.textContent?.trim()).toBe('http://purl.obolibrary.org/obo/doid.owl');
    expect(iriCell?.getAttribute('title')).toBe('http://purl.obolibrary.org/obo/doid.owl');
  });

  describe('asking a failed search again', () => {
    const failing = async (query: string) => {
      const fixture = createPicker();
      const search = vi.spyOn(client, 'search').mockRejectedValue(new Error('refused'));
      fixture.componentRef.setInput('query', query);
      await fixture.whenStable();
      await settle();
      await fixture.whenStable();
      search.mockRestore();
      const box = shadow(fixture).querySelector<HTMLInputElement>('.search input[type=search]')!;
      const enter = (init: KeyboardEventInit = {}) => {
        box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
        return fixture.whenStable();
      };
      const notice = () => shadow(fixture).querySelector('.notice')?.textContent ?? '';
      return { fixture, enter, notice };
    };

    it('happens on Enter in the search box, with the text as it is', async () => {
      const { enter, notice } = await failing('melanoma');
      expect(notice()).toContain('refused');
      client.lastQuery = null;
      await enter({ isComposing: true });
      expect(client.lastQuery).toBeNull();
      await enter();
      await settle();
      expect((client.lastQuery as SearchQuery | null)?.query).toBe('melanoma');
      expect(notice()).not.toContain('refused');
      // An answer on screen is not asked for again.
      client.lastQuery = null;
      await enter();
      expect(client.lastQuery).toBeNull();
    });

    it('does not send a text too short to search every ontology', async () => {
      const { enter, notice } = await failing('me');
      await vi.waitFor(() => expect(notice()).not.toBe(''), { timeout: 3000 });
      expect(notice()).toContain('Type at least 3 characters to search all ontologies');
      client.lastQuery = null;
      await enter();
      expect(client.lastQuery).toBeNull();
      expect(notice()).toContain('Type at least 3 characters');
    });
  });

  describe('an obsolete term added at an older release', () => {
    const release = 'rev-1';
    const add = async (record: Partial<ClassHit> | null) => {
      const fixture = createPicker();
      const picker = fixture.componentInstance;
      fixture.componentRef.setInput('selectionMode', 'constraints');
      await picker['run']('melanoma');
      const hit = { ...(at(client.response.results.class!.collection, 1) as ClassHit), obsolete: true };
      const search = vi.spyOn(client, 'search').mockImplementation((query) =>
        record === null
          ? Promise.reject(new Error('refused'))
          : Promise.resolve({
              query: query.query,
              sources: [{ ...at(client.response.sources, 1), version: { id: release } }],
              results: { class: { ...client.response.results.class!, collection: [{ ...hit, ...record }] } },
            }),
      );
      picker['setPins'](new Map([['DOID', { id: release }]]));
      // The release holds the term, which is what the tree read before a pinned term can be added says.
      vi.spyOn(picker as unknown as { unrecordable(): null }, 'unrecordable').mockReturnValue(null);
      picker['choose'](hit);
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      return { search, hit, warning: () => shadow(fixture).querySelector('.obsolete-warning')?.textContent ?? null };
    };

    it('is warned about where that release calls it obsolete too', async () => {
      const { search, hit, warning } = await add({ obsolete: true });
      expect(at(search.mock.calls, 0)[0]).toMatchObject({
        query: hit.termIri,
        sources: [{ sourceAcronym: 'DOID', version: { id: release } }],
      });
      expect(warning()).toContain('melanoma');
    });

    it.each([
      ['was live there', { obsolete: false }],
      ['cannot be read there', null],
    ])('is not warned about when it %s', async (_when, record) => {
      expect((await add(record)).warning()).toBeNull();
    });
  });

  it('says why a term whose address is not a web identifier cannot be added', () => {
    const picker = createPicker().componentInstance;
    const hit = at(client.response.results.class!.collection, 0) as ClassHit;
    expect(picker['unrecordable'](hit)).toBeNull();
    const reason = picker['unrecordable']({ ...hit, termIri: 'http://example.org/Respiratory System' });
    expect(reason && picker['localizer'].say(reason)).toBe(
      'This term cannot be added, because its ontology gives it an address that is not a valid web identifier.',
    );
  });
});

function tabsLabel(kind: string): string {
  return kind === 'property'
    ? 'Properties'
    : kind === 'class'
      ? 'Terms'
      : kind === 'branch'
        ? 'Branches'
        : 'Ontologies';
}
