import { vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient } from './search/terminology-client';
import { BranchHit, ClassHit, OntologyHit, SearchQuery, SearchResponse, SearchSelection } from './search/search-types';

const CLASS_HITS: readonly ClassHit[] = [
  {
    type: 'class',
    sourceSystem: 'bioportal',
    sourceAcronym: 'MESH',
    termIri: 'http://purl.bioontology.org/ontology/MESH/D008545',
    termType: 'class',
    termLabel: 'Melanoma',
    obsolete: false,
    hasChildren: true,
    descendantCount: 12,
  },
  {
    type: 'class',
    sourceSystem: 'bioportal',
    sourceAcronym: 'DOID',
    termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
    termType: 'class',
    termLabel: 'melanoma',
    obsolete: false,
    hasChildren: true,
    descendantCount: 31,
  },
  {
    type: 'class',
    sourceSystem: 'bioportal',
    sourceAcronym: 'NCIT',
    termIri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3224',
    termType: 'class',
    termLabel: 'Melanoma',
    obsolete: false,
    hasChildren: true,
    descendantCount: 321,
  },
];

const BRANCH_HITS: readonly BranchHit[] = [
  {
    type: 'branch',
    sourceSystem: 'bioportal',
    sourceAcronym: 'NCIT',
    termBaseIri: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3224',
    termBaseLabel: 'Melanoma',
    descendantCount: 321,
    obsolete: false,
  },
  {
    type: 'branch',
    sourceSystem: 'bioportal',
    sourceAcronym: 'DOID',
    termBaseIri: 'http://purl.obolibrary.org/obo/DOID_1909',
    termBaseLabel: 'melanoma',
    descendantCount: 31,
    obsolete: false,
  },
];

const ONTOLOGY_HITS: readonly OntologyHit[] = [
  { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'MELO', termCount: 400, matchCount: 38 },
  { type: 'ontology', sourceSystem: 'bioportal', sourceAcronym: 'NCIT', termCount: 190000, matchCount: 950 },
];

class TelemetryStubClient {
  readonly recorded: SearchSelection[] = [];

  setBaseUrl(_baseUrl: string | null): void {}

  async search(query: SearchQuery): Promise<SearchResponse> {
    const ontologyOrder = query.ontologyOrder === 'matches' ? [...ONTOLOGY_HITS].reverse() : ONTOLOGY_HITS;
    return {
      query: query.query,
      sources: [
        { sourceSystem: 'bioportal', sourceAcronym: 'MESH', authority: 'bioportal', served: 'local', pinnable: true },
        { sourceSystem: 'bioportal', sourceAcronym: 'DOID', authority: 'obofoundry', served: 'local', pinnable: true },
        { sourceSystem: 'bioportal', sourceAcronym: 'NCIT', authority: 'bioportal', served: 'local', pinnable: true },
        { sourceSystem: 'bioportal', sourceAcronym: 'MELO', authority: 'bioportal', served: 'local', pinnable: true },
      ],
      results: {
        class: { totalCount: 3, countCapped: false, page: 1, pageSize: 25, collection: CLASS_HITS },
        branch: { totalCount: 2, countCapped: false, page: 1, pageSize: 25, collection: BRANCH_HITS },
        ontology: { totalCount: 2, countCapped: false, page: 1, pageSize: 25, collection: ontologyOrder },
      },
    };
  }

  async hierarchy() {
    return { kind: 'absent' as const, reason: 'none' };
  }

  recordSelection(selection: SearchSelection): void {
    this.recorded.push(selection);
  }
}

describe('Shadow selection telemetry', () => {
  let client: TelemetryStubClient;

  beforeEach(() => {
    vi.useFakeTimers();
    client = new TelemetryStubClient();
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function runPicker(selectionMode: 'constraint' | 'constraints' = 'constraint') {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    fixture.componentRef.setInput('selectionMode', selectionMode);
    fixture.componentRef.setInput('query', 'melanoma');
    fixture.detectChanges();
    await vi.runAllTimersAsync();
    fixture.detectChanges();
    return fixture;
  }

  it('allows only answers from the current server to be selected or recorded', async () => {
    const fixture = await runPicker();
    const picker = fixture.componentInstance;
    const emitted = vi.fn();
    picker.selected.subscribe(emitted);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://replacement.example/');
    fixture.detectChanges();
    picker['choose'](CLASS_HITS[1]!);
    expect(emitted).not.toHaveBeenCalled();
    expect(client.recorded).toEqual([]);
    await vi.runAllTimersAsync();
    fixture.detectChanges();
    picker['choose'](CLASS_HITS[1]!);
    expect(emitted).toHaveBeenCalledOnce();
    expect(client.recorded).toHaveLength(1);
  });

  it('records termFold rank and foldSize on choose, but not on mark', async () => {
    const fixture = await runPicker('constraint');
    const picker = fixture.componentInstance;

    picker['mark'](CLASS_HITS[1]!);
    expect(client.recorded).toEqual([]);

    picker['choose'](CLASS_HITS[1]!);
    expect(client.recorded).toHaveLength(1);
    expect(client.recorded[0]).toMatchObject({
      query: 'melanoma',
      surface: 'termFold',
      authority: 'obofoundry',
      sourceAcronym: 'DOID',
      termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
      shownRank: 1,
      foldSize: 3,
      offset: 0,
      narrowed: false,
    });
    expect(client.recorded[0]!.sessionId.length).toBeGreaterThan(0);
  });

  it('records branchFold and ontologyTab selections with their shown ranks', async () => {
    const fixture = await runPicker('constraints');
    const picker = fixture.componentInstance;

    picker['choose'](BRANCH_HITS[1]!);
    picker['choose'](ONTOLOGY_HITS[1]!);

    expect(client.recorded).toHaveLength(2);
    expect(client.recorded[0]).toMatchObject({
      query: 'melanoma',
      surface: 'branchFold',
      authority: 'obofoundry',
      sourceAcronym: 'DOID',
      termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
      shownRank: 1,
      foldSize: 2,
      offset: 0,
      narrowed: false,
    });
    expect(client.recorded[1]).toMatchObject({
      query: 'melanoma',
      surface: 'ontologyTab',
      authority: 'bioportal',
      sourceAcronym: 'NCIT',
      shownRank: 1,
      foldSize: 2,
      offset: 0,
      narrowed: false,
    });
    expect(client.recorded[1]!.termIri).toBeUndefined();
    expect(client.recorded[0]!.sessionId).toBe(client.recorded[1]!.sessionId);
  });

  it('records narrowingPanel picks and marks subsequent picks as narrowed', async () => {
    const fixture = await runPicker('constraint');
    const picker = fixture.componentInstance;

    await picker['openNarrowing']();
    // Under ontologyOrder: 'matches', NCIT is rank 0 and MELO is rank 1.
    picker['toggleCandidate']({ sourceSystem: 'bioportal', sourceAcronym: 'MELO' });
    picker['applyNarrowing']();
    await vi.runAllTimersAsync();
    fixture.detectChanges();

    expect(client.recorded).toHaveLength(1);
    expect(client.recorded[0]).toMatchObject({
      query: 'melanoma',
      surface: 'narrowingPanel',
      authority: 'bioportal',
      sourceAcronym: 'MELO',
      shownRank: 1,
      foldSize: 2,
      offset: 0,
      narrowed: false,
    });

    picker['choose'](CLASS_HITS[0]!);
    expect(client.recorded).toHaveLength(2);
    expect(client.recorded[1]).toMatchObject({
      surface: 'termFold',
      sourceAcronym: 'MESH',
      shownRank: 0,
      narrowed: true,
    });
  });

  it('records alphabetical picks but excludes independent ontology name searches', async () => {
    const fixture = await runPicker();
    const picker = fixture.componentInstance;
    await picker['openNarrowing']();
    picker['setNarrowingOrder']('alpha');
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['narrowingFilter'].set('NCIT');
    picker['toggleCandidate'](ONTOLOGY_HITS[1]!);
    picker['narrowingFilter'].set('');
    picker['setNarrowingOrder']('matches');
    expect(client.recorded).toEqual([]);
    picker['applyNarrowing']();
    expect(client.recorded).toMatchObject([{ sourceAcronym: 'MELO', shownRank: 0, foldSize: 2, narrowed: true }]);
  });

  it('records local A–Z after a Recommended fetch without needing another response', async () => {
    const picker = (await runPicker()).componentInstance;
    await picker['openNarrowing']();
    picker['setNarrowingOrder']('relevance');
    await vi.runAllTimersAsync();
    picker['setNarrowingOrder']('alpha');
    picker['toggleCandidate'](ONTOLOGY_HITS[1]!);
    picker['applyNarrowing']();
    expect(client.recorded).toMatchObject([{ sourceAcronym: 'NCIT', shownRank: 1, foldSize: 2, narrowed: true }]);
  });

  it('discards cancelled and cleared drafts and takes a new position on reselection', async () => {
    const picker = (await runPicker()).componentInstance;
    await picker['openNarrowing']();
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['closeNarrowing']();
    await picker['openNarrowing']();
    picker['toggleCandidate'](ONTOLOGY_HITS[1]!);
    picker['clearDraft']();
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['setNarrowingOrder']('alpha');
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['applyNarrowing']();
    expect(client.recorded).toMatchObject([{ sourceAcronym: 'MELO', shownRank: 0, foldSize: 2, narrowed: true }]);
  });

  it('allows host opt-out without blocking search, narrowing or selection', async () => {
    const fixture = await runPicker();
    const picker = fixture.componentInstance;
    fixture.componentRef.setInput('disableSelectionTelemetry', true);
    fixture.detectChanges();
    const selected = vi.fn();
    picker.selected.subscribe(selected);
    await picker['openNarrowing']();
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    picker['applyNarrowing']();
    await vi.runAllTimersAsync();
    fixture.detectChanges();
    picker['choose'](CLASS_HITS[0]!);
    expect(selected).toHaveBeenCalledOnce();
    expect(client.recorded).toEqual([]);
  });

  it('changes the session when the server changes and drops stale positions', async () => {
    const fixture = await runPicker();
    const picker = fixture.componentInstance;
    const session = picker['telemetrySessionId']();
    await picker['openNarrowing']();
    picker['toggleCandidate'](ONTOLOGY_HITS[0]!);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://replacement.example/');
    fixture.detectChanges();
    picker['applyNarrowing']();
    expect(picker['telemetrySessionId']()).not.toBe(session);
    expect(client.recorded).toEqual([]);
  });

  it('skips telemetry for tree-walk terms that were not in the search fold', async () => {
    const fixture = await runPicker('constraint');
    const picker = fixture.componentInstance;

    picker['choose']({
      ...CLASS_HITS[1]!,
      termIri: 'http://purl.obolibrary.org/obo/DOID_999999',
      termLabel: 'child term from tree',
    });
    expect(client.recorded).toEqual([]);
  });

  it('switches narrowing panel sort between matches, recommended, and client-side A–Z', async () => {
    const fixture = await runPicker('constraint');
    const picker = fixture.componentInstance;

    await picker['openNarrowing']();
    // Default 'matches': NCIT (950) before MELO (38).
    expect(picker['visibleCandidateVMs']().map((vm) => vm.candidate.sourceAcronym)).toEqual(['NCIT', 'MELO']);

    // Switch to 'alpha': sorts alphabetically on the client without refetching.
    picker['setNarrowingOrder']('alpha');
    expect(picker['visibleCandidateVMs']().map((vm) => vm.candidate.sourceAcronym)).toEqual(['MELO', 'NCIT']);

    // Switch to 'relevance': re-fetches with ontologyOrder: 'relevance' (MELO before NCIT).
    picker['setNarrowingOrder']('relevance');
    await vi.runAllTimersAsync();
    expect(picker['visibleCandidateVMs']().map((vm) => vm.candidate.sourceAcronym)).toEqual(['MELO', 'NCIT']);
  });

  it('renders a dim imported cue only on hits flagged imported', async () => {
    const fixture = await runPicker('constraint');
    const picker = fixture.componentInstance;
    const importedHit: ClassHit = {
      ...CLASS_HITS[2]!,
      sourceAcronym: 'GENEPIO',
      termIri: 'http://purl.obolibrary.org/obo/DOID_1909',
      imported: true,
    };
    const current = picker['response']()!;
    picker['response'].set({
      ...current,
      results: {
        ...current.results,
        class: { ...current.results.class!, collection: [CLASS_HITS[0]!, importedHit] },
      },
    });
    const group = picker['labelGroups']()[0]!;
    picker['toggle'](group.key, group.hits);
    fixture.detectChanges();

    const rows = [...(fixture.nativeElement.shadowRoot as ShadowRoot).querySelectorAll('.child')];
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).not.toContain('imported');
    expect(rows[1]!.textContent).toContain('imported');
  });
});
