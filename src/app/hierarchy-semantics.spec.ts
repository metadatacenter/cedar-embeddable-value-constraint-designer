import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { TerminologyClient } from './search/terminology-client';
import type { ControlledTermSet } from './search/constraint-set';
import type { ClassHit, SearchQuery, SearchResponse } from './search/search-types';
import { at } from '../testing/at';

const OBSOLETE_IRI = 'http://purl.obolibrary.org/obo/DOID_retired';

/** A client that answers every read with one class, obsolete or not as the test sets it. */
class StubClient {
  baseUrl: string | null = null;
  obsolete = true;
  queries: SearchQuery[] = [];

  setBaseUrl(baseUrl: string | null): void {
    this.baseUrl = baseUrl;
  }

  async search(query: SearchQuery): Promise<SearchResponse> {
    this.queries.push(query);
    const hit: ClassHit = {
      type: 'class',
      sourceSystem: 'bioportal',
      sourceAcronym: 'DOID',
      termIri: query.query,
      termType: 'class',
      termLabel: 'Retired disease',
      obsolete: this.obsolete,
      hasChildren: false,
      descendantCount: 0,
    };
    return {
      query: query.query,
      sources: [{ sourceSystem: 'bioportal', sourceAcronym: 'DOID', served: 'local', pinnable: true }],
      results: {
        class: { totalCount: 1, countCapped: false, page: 1, pageSize: 1, collection: [hit] },
      },
    };
  }
}

const branch = {
  sourceType: 'ontology-branch' as const,
  sourceId: 'NCIT',
  sourceSystem: 'bioportal',
  branchRootId: 'http://ncicb.nci.nih.gov/xml/owl/EVS/Thesaurus.owl#C3262',
  branchRootName: 'Neoplasm',
  searchDepth: 0,
};

const retiredTerm = {
  sourceType: 'ontology-term' as const,
  sourceId: OBSOLETE_IRI,
  sourceName: 'Retired disease',
  ontologyId: 'DOID',
  sourceSystem: 'bioportal',
  termType: 'OntologyClass' as const,
};

describe('hierarchy semantics and the inactive-term policy in the constraint table', () => {
  let client: StubClient;

  beforeEach(() => {
    client = new StubClient();
    TestBed.configureTestingModule({}).overrideComponent(CedarEmbeddableTermPicker, {
      set: { providers: [{ provide: TerminologyClient, useValue: client }] },
    });
  });

  function createPicker(set: ControlledTermSet, readOnly = false) {
    const fixture = TestBed.createComponent(CedarEmbeddableTermPicker);
    fixture.componentRef.setInput('terminologyBaseUrl', 'https://terms.example/');
    fixture.componentRef.setInput('inline', true);
    fixture.componentRef.setInput('readOnly', readOnly);
    fixture.componentRef.setInput('constraintSet', set);
    fixture.detectChanges();
    const emitted: ControlledTermSet[] = [];
    fixture.componentInstance.constraintsSelected.subscribe((value) => emitted.push(value));
    const table = () =>
      (fixture.nativeElement.shadowRoot as ShadowRoot).querySelector('cetp-constraint-table') as HTMLElement;
    const draft = () => fixture.componentInstance['draft']() as ControlledTermSet;
    return { fixture, table, draft, emitted };
  }

  async function expandAll(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }, table: Element) {
    table.querySelectorAll<HTMLButtonElement>('button.constraint-toggle').forEach((toggle) => toggle.click());
    fixture.detectChanges();
    await fixture.whenStable();
    // The metadata reads answer in later microtasks than the one that settles the fixture.
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  }

  it('states where an answer its own list defines comes from, without a vocabulary or a release', async () => {
    const cadsr: ControlledTermSet['constraints'][number] = {
      sourceType: 'ontology-term',
      sourceId: 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive',
      label: 'ALIVE',
      ontologyId: 'LOCAL',
      source: 'LOCAL',
      termType: 'Value',
    };
    const own: ControlledTermSet['constraints'][number] = {
      ...cadsr,
      sourceId: 'https://example.org/values/other',
      label: 'Other',
    };
    for (const readOnly of [true, false]) {
      const { fixture, table: tableOf } = createPicker({ constraints: [cadsr, own], actions: [] }, readOnly);
      const table = tableOf();
      await expandAll(fixture, table);
      const read = (selector: string) =>
        [...table.querySelectorAll(selector)].map((node) => node.textContent?.replace(/\s+/g, ' ').trim());
      expect(read('.source-release')).toEqual(['caDSR', 'Defined in this list']);
      expect(read('.constraint-details dl')).toEqual([
        `SourcecaDSRIdentifier${cadsr.sourceId}`,
        `SourceDefined in this listIdentifier${own.sourceId}`,
      ]);
      expect(table.textContent).not.toMatch(/LOCAL|BioPortal|latest/);
    }
  });

  it('gives the release of a whole ontology in its details, as it does for a term', async () => {
    vi.spyOn(client, 'search').mockImplementation((query) =>
      Promise.resolve({
        query: query.query,
        sources: [
          {
            sourceSystem: 'bioportal',
            sourceAcronym: 'DOID',
            served: 'local',
            pinnable: true,
            version: { id: 'rev-9', declaredVersion: '2026-11', effectiveDate: '2026-11-30T00:00:00Z' },
          },
        ],
        results: {},
      }),
    );
    const { fixture, table: tableOf } = createPicker({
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
    await expandAll(fixture, tableOf());
    const details = tableOf().querySelector('.constraint-details dl')?.textContent?.replace(/\s+/g, ' ');
    expect(details).toContain('latest · 2026-11');
    expect(details).toContain('2026-11-30');
  });

  describe('branch scope', () => {
    it('offers the three operators beside the depth and selects the root and descendants by default', async () => {
      const { fixture, table: tableOf } = createPicker({ constraints: [branch], actions: [] });
      const table = tableOf();
      expect(table.querySelector('.constraint-scope')).toBeNull();
      await expandAll(fixture, table);
      const select = table.querySelector<HTMLSelectElement>('.scope-editor select')!;
      expect(select).not.toBeNull();
      expect(table.querySelector('label[for="branch-scope-0"]')?.textContent?.trim()).toBe('Branch scope');
      expect([...select.options].map((option) => [option.value, option.textContent?.trim()])).toEqual([
        ['is-a', 'Include root and descendants'],
        ['descendant-of', 'Descendants only (exclude root)'],
        ['descendant-leaf', 'Leaf terms only'],
      ]);
      expect(select.value).toBe('is-a');
      // The scope sits beside the depth, in the same details list.
      expect(select.closest('dd')?.nextElementSibling?.classList.contains('depth-caption')).toBe(true);
    });

    it('stores a chosen operator on the branch, badges the collapsed row, and leaves is-a unstated', async () => {
      const { fixture, table: tableOf, draft, emitted } = createPicker({ constraints: [branch], actions: [] });
      const table = tableOf();
      await expandAll(fixture, table);
      const select = table.querySelector<HTMLSelectElement>('.scope-editor select')!;

      for (const [operator, badge] of [
        ['descendant-of', 'Descendants only'],
        ['descendant-leaf', 'Leaf terms only'],
      ] as const) {
        select.value = operator;
        select.dispatchEvent(new Event('change'));
        fixture.detectChanges();
        expect(draft().constraints[0]).toMatchObject({ operator });
        expect(at(emitted, -1).constraints[0]).toMatchObject({ operator });
        expect(table.querySelector('.constraint-scope')?.textContent?.trim()).toBe(badge);
      }

      select.value = 'is-a';
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect('operator' in at(draft().constraints, 0)).toBe(false);
      expect(table.querySelector('.constraint-scope')).toBeNull();
    });

    it('says how deep a limited branch goes in the collapsed row, beside its operator', () => {
      const badges = (set: { searchDepth: number; operator?: 'descendant-of' }) => {
        const { table } = createPicker({ constraints: [{ ...branch, ...set }], actions: [] });
        return [...table().querySelectorAll('.constraint-scope')].map((badge) => badge.textContent?.trim());
      };
      expect(badges({ searchDepth: 0 })).toEqual([]);
      expect(badges({ searchDepth: 1 })).toEqual(['1 level']);
      expect(badges({ searchDepth: 3, operator: 'descendant-of' })).toEqual(['Descendants only', '3 levels']);
    });

    it('states the operator as text in the read-only table', async () => {
      const { fixture, table: tableOf } = createPicker(
        { constraints: [{ ...branch, operator: 'descendant-leaf' }], actions: [] },
        true,
      );
      const table = tableOf();
      expect(table.querySelector('.constraint-scope')?.textContent?.trim()).toBe('Leaf terms only');
      await expandAll(fixture, table);
      expect(table.querySelector('.scope-editor select')).toBeNull();
      expect(table.querySelector('.scope-caption')?.textContent?.trim()).toBe('Branch scope');
      expect(table.querySelector('.scope-editor')?.textContent?.trim()).toBe('Leaf terms only');
    });

    it('refuses an operator outside the three', () => {
      const { fixture } = createPicker({
        constraints: [{ ...branch, operator: 'subclass-of' as never }],
        actions: [],
      });
      expect(fixture.componentInstance.validationReport()).toEqual([
        { path: 'constraints/0', row: 1, code: 'operator' },
      ]);
    });

    it('keeps two branches on one root apart when they select differently', () => {
      const { fixture } = createPicker({
        constraints: [branch, { ...branch, operator: 'descendant-of' }],
        actions: [],
      });
      expect(fixture.componentInstance.validationReport()).toEqual([]);
    });
  });

  describe('inactive terms', () => {
    it('toggles includeInactive on the set, leaving false unstated', () => {
      const { fixture, table: tableOf, draft, emitted } = createPicker({ constraints: [branch], actions: [] });
      const table = tableOf();
      const toggle = table.querySelector<HTMLInputElement>('.include-inactive input[type=checkbox]')!;
      expect(toggle.checked).toBe(false);
      expect(table.querySelector('.include-inactive label')?.textContent?.trim()).toBe(
        'Include retired / obsolete terms',
      );
      expect(toggle.getAttribute('aria-describedby')).toBe('include-inactive-hint');

      toggle.checked = true;
      toggle.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(draft().includeInactive).toBe(true);
      expect(at(emitted, -1).includeInactive).toBe(true);

      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect('includeInactive' in draft()).toBe(false);
    });

    it('shows a pill in the read-only table only when the set admits inactive terms', () => {
      const admitting = createPicker({ constraints: [branch], actions: [], includeInactive: true }, true);
      expect(admitting.table().querySelector('.include-inactive input')).toBeNull();
      expect(admitting.table().querySelector('.include-inactive-pill')?.textContent?.trim()).toBe(
        'Includes retired / obsolete terms',
      );
      const excluding = createPicker({ constraints: [branch], actions: [] }, true);
      expect(excluding.table().querySelector('.include-inactive-pill')).toBeNull();
    });

    it('refuses an includeInactive that is not a boolean', () => {
      const { fixture } = createPicker({
        constraints: [branch],
        actions: [],
        includeInactive: 'yes' as never,
      });
      expect(fixture.componentInstance.validationReport()).toEqual([{ path: 'includeInactive', code: 'shape' }]);
    });

    it('warns about a term its metadata marks obsolete, and admits inactive terms in one click', async () => {
      const { fixture, table: tableOf, draft } = createPicker({ constraints: [retiredTerm], actions: [] });
      const table = tableOf();
      expect(table.querySelector('.obsolete-warning')).toBeNull();
      await expandAll(fixture, table);
      const warning = table.querySelector('.obsolete-warning');
      expect(warning?.getAttribute('role')).toBe('status');
      expect(warning?.textContent).toContain('Retired disease is marked obsolete');
      const button = warning!.querySelector<HTMLButtonElement>('button.include-inactive-action')!;
      expect(button.textContent?.trim()).toBe('Include retired / obsolete terms');

      button.click();
      fixture.detectChanges();
      expect(draft().includeInactive).toBe(true);
      expect(table.querySelector('.obsolete-warning')).toBeNull();
      expect(table.querySelector<HTMLInputElement>('.include-inactive input')!.checked).toBe(true);
    });

    it('warns about a term an author picked from a result marked obsolete', () => {
      const { fixture, table } = createPicker({ constraints: [], actions: [] });
      fixture.componentInstance['choose']({
        type: 'class',
        sourceSystem: 'bioportal',
        sourceAcronym: 'DOID',
        termIri: OBSOLETE_IRI,
        termType: 'class',
        termLabel: 'Retired disease',
        obsolete: true,
        hasChildren: false,
        descendantCount: 0,
      } satisfies ClassHit);
      fixture.detectChanges();
      expect(table().querySelectorAll('button.constraint-toggle')).toHaveLength(1);
      expect(table().querySelector('.obsolete-warning')?.textContent).toContain('Retired disease');
    });

    it('does not warn where the set admits inactive terms, or where no term is known to be obsolete', async () => {
      const admitting = createPicker({ constraints: [retiredTerm], actions: [], includeInactive: true });
      await expandAll(admitting.fixture, admitting.table());
      expect(admitting.table().querySelector('.obsolete-warning')).toBeNull();

      client.obsolete = false;
      const current = createPicker({ constraints: [retiredTerm], actions: [] });
      await expandAll(current.fixture, current.table());
      expect(current.table().querySelector('.obsolete-warning')).toBeNull();
    });

    it('warns without the button in the read-only table', async () => {
      const { fixture, table: tableOf } = createPicker({ constraints: [retiredTerm], actions: [] }, true);
      const table = tableOf();
      await expandAll(fixture, table);
      expect(table.querySelector('.obsolete-warning')?.textContent).toContain('Retired disease');
      expect(table.querySelector('.obsolete-warning button')).toBeNull();
    });
  });
});
