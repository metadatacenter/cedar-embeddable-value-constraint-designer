import { afterEach, describe, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { at } from '../testing/at';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { Localizer, languageTag, provideLocalization } from './i18n/localization';
import { ConstraintTableComponent } from './search/constraint-table';
import type { ControlledTermConfig, ControlledTermSet } from './search/constraint-set';
import { readSearchResponse, validHierarchy } from './search/response-validation';
import { plainCopy } from './search/plain-copy';
import { validateConstraints } from './search/constraint-validation';
import { constraintKind } from './search/constraint-presentation';
import { sourceKey } from './search/source-key';
import type { BranchHit, ClassHit, SearchQuery, SearchResponse } from './search/search-types';
import { TerminologyClient } from './search/terminology-client';

class CandidatePagingClient {
  readonly pagesRequested: number[] = [];
  readonly concurrentDuringPage2Plus: number[] = [];
  private inFlight = 0;

  baseUrl: string | null = null;
  totalCount = 550;

  setBaseUrl(baseUrl: string | null): void {
    this.baseUrl = baseUrl;
  }

  async search(query: SearchQuery): Promise<SearchResponse> {
    if (query.types?.includes('ontology') && query.ontologyOrder === 'matches') {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 200;
      this.pagesRequested.push(page);
      if (page >= 2) {
        this.inFlight++;
        this.concurrentDuringPage2Plus.push(this.inFlight);
      }
      try {
        await Promise.resolve();
        const start = (page - 1) * pageSize;
        const firstId = page > 1 ? start - 1 : 0;
        const end = Math.min(this.totalCount, start + pageSize);
        const hits = Array.from({ length: Math.max(0, end - firstId) }, (_, i) => ({
          type: 'ontology' as const,
          sourceSystem: 'bioportal',
          sourceAcronym: `ONT${firstId + i}`,
          matchCount: 500 - i,
        })).slice(0, pageSize);
        return {
          query: query.query,
          sources: hits.map((h) => ({
            sourceSystem: h.sourceSystem,
            sourceAcronym: h.sourceAcronym,
            sourceName: `Ontology ${h.sourceAcronym}`,
            served: 'local' as const,
            pinnable: false,
          })),
          results: {
            ontology: {
              totalCount: this.totalCount,
              countCapped: false,
              page,
              pageSize,
              collection: hits,
            },
          },
        };
      } finally {
        if (page >= 2) this.inFlight--;
      }
    }
    return {
      query: query.query,
      sources: [
        {
          sourceSystem: 'bioportal',
          sourceAcronym: 'ONT0',
          sourceName: 'Ontology ONT0',
          served: 'local',
          pinnable: false,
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
              sourceAcronym: 'ONT0',
              termIri: 'http://example.org/term/0',
              termType: 'class',
              termLabel: 'disease',
              obsolete: false,
              hasChildren: false,
              descendantCount: 0,
            },
          ],
        },
      },
    };
  }
}

function makeBranchConstraint(index: number, depth = 0): ControlledTermConfig {
  return {
    sourceType: 'ontology-branch',
    branchRootId: `http://example.org/branch/${index}`,
    branchRootName: `Branch ${index % 25}`,
    sourceId: `ONT${index % 10}`,
    searchDepth: depth,
  };
}

describe('performance caching and invalidation invariants', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('bounds languageTag cache cleanly and invalidates Localizer caches on language switch', () => {
    TestBed.configureTestingModule({ providers: provideLocalization() });
    const localizer = TestBed.inject(Localizer);

    for (let i = 0; i < 650; i++) {
      expect(languageTag(`en-x-${i}`)).toBe(`en-x-${i}`);
    }
    expect(languageTag('EN-us')).toBe('en-US');
    expect(languageTag(undefined)).toBeNull();
    expect(languageTag('bad tag!')).toBeNull();

    localizer.use('en');
    const enLatest = localizer.t('common.latest');
    const enNumber = localizer.number(1234);

    localizer.use('hu');
    const huLatest = localizer.t('common.latest');
    const huNumber = localizer.number(1234);

    expect(huLatest).not.toBe(enLatest);
    expect(huNumber).not.toBe(enNumber);

    localizer.use('en');
    expect(localizer.t('common.latest')).toBe(enLatest);
    expect(localizer.number(1234)).toBe(enNumber);
  });

  it('preserves row keys across large constraint sets and transfers departed clone keys accurately', () => {
    TestBed.configureTestingModule({
      imports: [ConstraintTableComponent],
      providers: provideLocalization(),
    });
    const fixture = TestBed.createComponent(ConstraintTableComponent);
    const initial: ControlledTermConfig[] = Array.from({ length: 300 }, (_, i) => makeBranchConstraint(i));
    fixture.componentRef.setInput('set', { constraints: initial, actions: [] } satisfies ControlledTermSet);
    fixture.detectChanges();

    const comp = fixture.componentInstance;
    const originalIds = initial.map((c) => comp['rowKey'](c));
    expect(new Set(originalIds).size).toBe(300);

    // Replace index 120 in place (like editing searchDepth) and leave duplicate-named rows intact.
    const editedRow = makeBranchConstraint(120, 3);
    const updated = [...initial];
    updated[120] = editedRow;
    fixture.componentRef.setInput('set', { constraints: updated, actions: [] } satisfies ControlledTermSet);
    fixture.detectChanges();

    expect(comp['rowKey'](editedRow)).toBe(originalIds[120]);
    expect(comp['rowKey'](at(updated, 0))).toBe(originalIds[0]);
    expect(comp['rowKey'](at(updated, 299))).toBe(originalIds[299]);

    // Add a genuinely new row at the end and remove an earlier row.
    const addedRow = makeBranchConstraint(999);
    const shrunk = [...updated.slice(1), addedRow];
    fixture.componentRef.setInput('set', { constraints: shrunk, actions: [] } satisfies ControlledTermSet);
    fixture.detectChanges();

    expect(comp['rowKey'](at(shrunk, 0))).toBe(originalIds[1]);
    expect(originalIds).not.toContain(comp['rowKey'](addedRow));
  });

  it('resolves unambiguous vs conflicting field-scope releases and keeps term rankings independent of name searches', () => {
    const client = new CandidatePagingClient();
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    }).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    const picker = fixture.componentInstance;

    const constraints: ControlledTermConfig[] = [
      {
        sourceType: 'ontology-term',
        ontologyId: 'DOID',
        sourceId: 'http://example.org/doid/1',
        sourceName: 'alpha',
        version: { id: 'v1', declaredVersion: '2026-01-01' },
      },
      {
        sourceType: 'ontology-term',
        ontologyId: 'DOID',
        sourceId: 'http://example.org/doid/2',
        sourceName: 'beta',
        version: { id: 'v1', declaredVersion: '2026-01-01' },
      },
      {
        sourceType: 'ontology-term',
        ontologyId: 'NCIT',
        sourceId: 'http://example.org/ncit/1',
        sourceName: 'gamma',
        version: { id: 'vA', declaredVersion: '2025-01' },
      },
      {
        sourceType: 'ontology-term',
        ontologyId: 'NCIT',
        sourceId: 'http://example.org/ncit/2',
        sourceName: 'delta',
        version: { id: 'vB', declaredVersion: '2026-01' },
      },
    ];
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terminology.example.org/api');
    fixture.componentRef.setInput('selectionMode', 'term');
    fixture.componentRef.setInput('fieldConstraints', { constraints, actions: [] } satisfies ControlledTermSet);
    fixture.detectChanges();

    expect(picker['versionOf']('DOID')).toBe('2026-01-01');
    expect(picker['versionOf']('NCIT')).toBe('');
    expect(picker['versionOf']('UNLISTED')).toBe('');

    picker['candidates'].set([
      { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'DOID', matchCount: 12 },
      { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'MONDO', matchCount: 7 },
    ]);
    picker['candidateSources'].set(
      new Map([
        [
          sourceKey({ sourceSystem: 'bioportal', sourceAcronym: 'DOID' }),
          {
            sourceSystem: 'bioportal',
            sourceAcronym: 'DOID',
            sourceName: 'Human Disease',
            served: 'local',
            pinnable: false,
          },
        ],
        [
          sourceKey({ sourceSystem: 'bioportal', sourceAcronym: 'MONDO' }),
          {
            sourceSystem: 'bioportal',
            sourceAcronym: 'MONDO',
            sourceName: 'Mondo Disease Ontology',
            served: 'local',
            pinnable: false,
          },
        ],
      ]),
    );

    expect(picker['visibleCandidates']().length).toBe(2);
    picker['narrowingFilter'].set('mondo');
    expect(picker['visibleCandidates']().map((c) => c.sourceAcronym)).toEqual(['DOID', 'MONDO']);
    picker['narrowingFilter'].set('HUMAN');
    expect(picker['visibleCandidates']().map((c) => c.sourceAcronym)).toEqual(['DOID', 'MONDO']);
    picker['narrowingFilter'].set('');
    expect(picker['visibleCandidates']().length).toBe(2);
  });

  it('caches childGroupOf meta cleanly and invalidates distinguisher when hierarchy changes parent collision', () => {
    const client = new CandidatePagingClient();
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    }).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    const picker = fixture.componentInstance;

    const a: ClassHit = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'GENEPIO',
      termIri: 'http://purl.obolibrary.org/obo/DOID_4',
      termType: 'class',
      termLabel: 'disease',
      obsolete: false,
      hasChildren: false,
      descendantCount: 0,
      path: [{ termIri: 'http://example.org/p1', termLabel: 'disposition' }],
    };
    const b: ClassHit = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'GENEPIO',
      termIri: 'http://purl.obolibrary.org/obo/MONDO_0000001',
      termType: 'class',
      termLabel: 'disease',
      obsolete: false,
      hasChildren: false,
      descendantCount: 0,
      path: [{ termIri: 'http://example.org/p2', termLabel: 'phenomenon' }],
    };
    const branch: BranchHit = {
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termBaseIri: 'http://example.org/branch',
      termBaseLabel: 'disease',
      obsolete: false,
      descendantCount: 5,
    };

    picker['response'].set({
      query: 'disease',
      sources: [
        { sourceSystem: 'bioportal', sourceAcronym: 'GENEPIO', served: 'local', pinnable: true, versionCount: 3 },
        { sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false, versionCount: 1 },
      ],
      results: {
        class: { totalCount: 2, countCapped: false, page: 1, pageSize: 25, collection: [a, b] },
        branch: { totalCount: 1, countCapped: false, page: 1, pageSize: 25, collection: [branch] },
      },
    });

    const firstGroup = picker['childGroupOf']([a, b]);
    expect(firstGroup.hasReleases).toBe(true);
    expect(firstGroup.rows.map((r) => r.parent)).toEqual(['disposition', 'phenomenon']);
    expect(picker['childGroupOf']([branch]).hasReleases).toBe(false);

    // Update hierarchy for `b` so both twins share parent `disposition` -> must fall back to shortId!
    picker['hierarchies'].set(
      new Map([
        [
          picker['heldKey'](b, picker['releaseOf'](b)),
          {
            kind: 'found',
            hierarchy: {
              sourceAcronym: 'GENEPIO',
              termIri: b.termIri,
              termLabel: 'disease',
              childCount: 0,
              descendantCount: 0,
              path: [{ termIri: 'http://example.org/p1', termLabel: 'disposition' }],
              children: [],
            },
          },
        ],
      ]),
    );

    const updatedGroup = picker['childGroupOf']([a, b]);
    expect(updatedGroup.rows.map((r) => r.byId)).toEqual([true, true]);
    expect(updatedGroup.rows.map((r) => r.apart)).toEqual(['DOID:4', 'MONDO:0000001']);
  });

  it('fetches exact-total candidate pages in bounded parallel batches cleanly', async () => {
    const client = new CandidatePagingClient();
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    }).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terminology.example.org/api');
    const picker = fixture.componentInstance;
    picker['text'].set('disease');
    fixture.detectChanges();

    await picker['loadCandidates']();

    expect(client.pagesRequested).toEqual([1, 2, 3]);
    expect(Math.max(...client.concurrentDuringPage2Plus)).toBe(2);
    expect(picker['candidates']().length).toBe(550);
  });

  it('caches repeated valid and invalid IRIs safely per validation call', () => {
    const validHits = Array.from({ length: 120 }, (_, i) => ({
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termIri: `http://example.org/term/${i % 10}`,
      termType: 'class',
      termLabel: `Term ${i}`,
      obsolete: false,
      hasChildren: false,
    }));

    const accepted = readSearchResponse({
      query: 'term',
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
      results: {
        class: { totalCount: 120, countCapped: false, page: 1, pageSize: 120, collection: validHits },
      },
    });
    expect(accepted?.results.class?.collection.length).toBe(120);

    const partial = readSearchResponse({
      query: 'term',
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
      results: {
        class: {
          totalCount: 2,
          countCapped: false,
          page: 1,
          pageSize: 25,
          collection: [validHits[0], { ...validHits[0], termIri: 'not a valid iri' }],
        },
      },
    });
    expect(partial?.results.class).toMatchObject({ collection: [validHits[0]], receivedCount: 2 });

    expect(
      validHierarchy(
        {
          sourceAcronym: 'DOID',
          termIri: 'http://example.org/term/0',
          termLabel: 'Root',
          childCount: 1,
          descendantCount: 1,
          path: [{ termIri: 'http://example.org/term/0', termLabel: 'Root' }],
          children: [{ termIri: 'bad iri', termLabel: 'Bad', hasChildren: false }],
        },
        'DOID',
        'http://example.org/term/0',
      ),
    ).toBe(false);
  });

  it('preserves same-page duplicate placements and merges live sources during loadMore', async () => {
    const page2BranchA: BranchHit = {
      type: 'branch',
      sourceSystem: 'bioportal',
      sourceAcronym: 'MESH',
      termBaseIri: 'http://example.org/branch/multi',
      termBaseLabel: 'Poly Branch',
      path: [{ termIri: 'http://example.org/p1', termLabel: 'Root A' }],
      obsolete: false,
      descendantCount: 2,
    };
    const page2BranchB: BranchHit = {
      ...page2BranchA,
      path: [{ termIri: 'http://example.org/p2', termLabel: 'Root B' }],
    };
    let resolvePage2!: (res: SearchResponse) => void;
    const page2Promise = new Promise<SearchResponse>((resolve) => {
      resolvePage2 = resolve;
    });
    const client = {
      setBaseUrl() {},
      async search(query: SearchQuery): Promise<SearchResponse> {
        if ((query.page ?? 1) === 2) return page2Promise;
        return {
          query: query.query,
          sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
          results: {
            branch: {
              totalCount: 30,
              countCapped: false,
              page: 1,
              pageSize: 25,
              receivedCount: 25,
              collection: [
                {
                  type: 'branch',
                  sourceSystem: 'bioportal',
                  sourceAcronym: 'DOID',
                  termBaseIri: 'http://example.org/branch/1',
                  termBaseLabel: 'First',
                  obsolete: false,
                  descendantCount: 1,
                },
              ],
            },
          },
        };
      },
    };
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    }).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terminology.example.org/api');
    const picker = fixture.componentInstance;
    picker['text'].set('disease');
    fixture.detectChanges();
    await picker['run']('disease');

    const loadMoreTask = picker['loadMore']('branch', false);
    // Simulate loadCandidates updating live response sources while loadMore is in flight.
    picker['response'].update((curr) =>
      curr
        ? {
            ...curr,
            sources: [
              ...curr.sources,
              { sourceSystem: 'bioportal', sourceAcronym: 'MID_FLIGHT', served: 'local', pinnable: false },
            ],
          }
        : curr,
    );
    resolvePage2({
      query: 'disease',
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'MESH', served: 'local', pinnable: false }],
      results: {
        branch: {
          totalCount: 30,
          countCapped: false,
          page: 2,
          pageSize: 25,
          receivedCount: 2,
          collection: [page2BranchA, page2BranchB],
        },
      },
    });
    await loadMoreTask;

    const hits = picker['response']()?.results.branch?.collection ?? [];
    expect(hits).toHaveLength(3);
    const acronyms = (picker['response']()?.sources ?? []).map((s) => s.sourceAcronym);
    expect(acronyms).toContain('MID_FLIGHT');
    expect(acronyms).toContain('MESH');
  });

  it('fetches past page-1 total estimate when overlapping candidate pages shift trailing ontologies', async () => {
    const client = new CandidatePagingClient();
    client.totalCount = 600;
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    }).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terminology.example.org/api');
    const picker = fixture.componentInstance;
    picker['text'].set('disease');
    fixture.detectChanges();

    await picker['loadCandidates']();
    expect(client.pagesRequested).toEqual([1, 2, 3, 4]);
    expect(picker['candidates']().length).toBe(600);
  });

  it('guards plainCopy __proto__, constraintKind prototype keys, Localizer -0, and label language validation', () => {
    const malicious = JSON.parse(
      '{"constraints":[{"sourceType":"ontology","ontologyId":"DOID","version":{"id":"v1","__proto__":{"extra":1}}}],"actions":[]}',
    ) as ControlledTermSet;
    const copied = plainCopy(malicious);
    expect(Object.hasOwn(at(copied.constraints, 0).version!, '__proto__')).toBe(true);
    expect(validateConstraints(copied).some((p) => p.code === 'version')).toBe(true);

    expect(constraintKind({ sourceType: 'constructor' } as unknown as ControlledTermConfig)).toBe('');
    expect(constraintKind({ sourceType: 'toString' } as unknown as ControlledTermConfig)).toBe('');

    TestBed.configureTestingModule({ providers: provideLocalization() });
    const localizer = TestBed.inject(Localizer);
    localizer.use('en');
    expect(localizer.number(0)).toBe('0');
    expect(localizer.number(-0)).toBe(new Intl.NumberFormat('en-US').format(-0));
    expect(languageTag(['en'] as unknown as string)).toBeNull();

    const badLabelLang = readSearchResponse({
      query: 'term',
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: false }],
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
              termIri: 'http://example.org/term/0',
              termType: 'class',
              termLabel: 'Term 0',
              matchedLabels: [{ label: 'Term 0', language: ['en'] }],
              obsolete: false,
              hasChildren: false,
            },
          ],
        },
      },
    });
    expect(badLabelLang).toBeNull();
  });

  it('does not churn childGroupCache on mark changes in single-release searches', () => {
    TestBed.configureTestingModule({
      imports: [CedarEmbeddableTermPicker],
      providers: provideLocalization(),
    });
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    const picker = fixture.componentInstance;
    const hitA: ClassHit = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termIri: 'http://example.org/term/a',
      termType: 'class',
      termLabel: 'Alpha',
      obsolete: false,
      hasChildren: false,
      descendantCount: 0,
    };
    const hitB: ClassHit = { ...hitA, termIri: 'http://example.org/term/b', termLabel: 'Beta' };
    const before = picker['childGroupCache']();
    picker['marked'].set(hitA);
    expect(picker['childGroupCache']()).toBe(before);
    picker['marked'].set(hitB);
    expect(picker['childGroupCache']()).toBe(before);
  });
});
