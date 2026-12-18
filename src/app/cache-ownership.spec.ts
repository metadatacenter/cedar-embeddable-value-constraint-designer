import { afterEach, expect, it } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { CedarEmbeddableTermPicker } from './cedar-embeddable-term-picker';
import { provideLocalization } from './i18n/localization';
import { HierarchyOutcome, TerminologyClient } from './search/terminology-client';
import type { ClassHit, SearchResponse, SourceBlock } from './search/search-types';

afterEach(() => TestBed.resetTestingModule());
const hit = (id: number): ClassHit => ({
  type: 'class',
  sourceSystem: 'bioportal',
  sourceAcronym: 'ONT',
  termIri: `https://example.org/t/${id}`,
  termType: 'class',
  termLabel: 'Disease',
  obsolete: false,
  hasChildren: false,
  descendantCount: 0,
});
const source: SourceBlock = {
  sourceSystem: 'bioportal',
  sourceAcronym: 'ONT',
  sourceName: 'Ontology',
  served: 'local',
  pinnable: true,
  versionCount: 2,
  sourceIri: 'https://example.org/old',
};
const response = (sources: SourceBlock[], hits: ClassHit[]): SearchResponse => ({
  query: 'disease',
  sources,
  results: { class: { totalCount: 100, countCapped: false, page: 1, pageSize: 25, collection: hits } },
});
function setup(next: SearchResponse) {
  TestBed.configureTestingModule({
    imports: [CedarEmbeddableTermPicker],
    providers: provideLocalization(),
  }).overrideComponent(CedarEmbeddableTermPicker, {
    set: { providers: [{ provide: TerminologyClient, useValue: { setBaseUrl() {}, search: async () => next } }] },
  });
  return TestBed.createComponent(CedarEmbeddableTermPicker);
}

it.each<Partial<SourceBlock>>([
  { sourceIri: 'https://example.org/new' },
  { reason: 'New explanation' },
  { links: { landingPage: 'https://example.org/about' } },
  { links: { icon: 'https://example.org/icon.svg' } },
  { version: { superseded: true } },
  { versions: [{ id: 'v2' }] },
  { versions: [{ effectiveDate: '2026-01-01' }] },
  { versions: [{ declaredVersion: 'new' }] },
  { versions: [{ superseded: true }] },
])('retains updated source metadata from a later page: %j', async (change) => {
  const initial = { ...source, versions: [{}] };
  const nextSource = { ...initial, ...change };
  const fixture = setup(response([nextSource], [hit(25)]));
  const picker = fixture.componentInstance;
  picker['text'].set('disease');
  picker['settle'](
    response(
      [initial],
      Array.from({ length: 25 }, (_, i) => hit(i)),
    ),
  );
  await picker['loadMore']('class');
  expect(picker['response']()?.sources[0]).toEqual(nextSource);
});

it.each([false, true])(
  'updates parent caches when marking selects another loaded release (shared parent=%s)',
  (sharedParent) => {
    const a = hit(1),
      b = hit(2);
    const fixture = setup(response([source], [a, b]));
    fixture.componentRef.setInput('selectionMode', 'term');
    fixture.componentRef.setInput('fieldConstraints', {
      constraints: ['v1', 'v2'].map((id) => ({
        sourceType: 'ontology',
        ontologyId: 'ONT',
        ontologyName: 'Ontology',
        sourceUri: 'https://example.org/ontology',
        version: { id },
      })),
      actions: [],
    });
    fixture.detectChanges();
    const picker = fixture.componentInstance;
    picker['response'].set(response([source], [a, b]));
    const found = (term: ClassHit, label: string) => ({
      kind: 'found' as const,
      hierarchy: {
        sourceAcronym: 'ONT',
        termIri: term.termIri,
        termLabel: term.termLabel,
        totalCount: 0,
        childCount: 0,
        descendantCount: 0,
        path: [{ termIri: `https://example.org/${label}`, termLabel: label }],
        children: [],
      },
    });
    picker['hierarchies'].set(
      new Map<string, HierarchyOutcome>([
        [picker['heldKey'](a, 'v1'), { kind: 'absent', reason: 'Absent' }],
        [picker['heldKey'](a, 'v2'), found(a, 'Parent A2')],
        [picker['heldKey'](b, 'v1'), found(b, 'Parent B1')],
        [picker['heldKey'](b, 'v2'), found(b, sharedParent ? 'Parent A2' : 'Parent B2')],
      ]),
    );
    const hits = [a, b];
    expect(picker['severalReleases']().size).toBe(1);
    const before = picker['childGroupOf'](hits);
    expect(before.rows[1]?.parent).toBe('Parent B1');
    expect(picker['childGroupOf'](hits)).toBe(before);
    expect(picker['byParent'](hits)).toBe(true);
    picker['mark'](a);
    fixture.detectChanges();
    const after = picker['childGroupOf'](hits);
    expect(picker['byParent'](hits)).toBe(!sharedParent);
    expect(after.rows[1]?.parent).toBe(sharedParent ? '' : picker['parentOf'](b));
  },
);
