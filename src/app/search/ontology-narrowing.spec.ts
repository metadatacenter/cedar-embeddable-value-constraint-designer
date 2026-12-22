import { describe, expect, it, vi } from 'vitest';
import { focusLost } from './focus-lost';
import {
  boundedSet,
  fetchOntologyPages,
  mergeSources,
  NARROWING_PAGE,
  rankOntologyNameMatches,
} from './ontology-narrowing';
import type { OntologyHit, SearchResponse, SourceBlock } from './search-types';
import { sourceKey } from './source-key';
import type { TerminologyClient } from './terminology-client';

function ontologyHit(acronym: string, system = 'bioportal'): OntologyHit {
  return {
    type: 'ontology',
    sourceSystem: system,
    sourceAcronym: acronym,
    termCount: 100,
  };
}

function sourceBlock(acronym: string, name: string, system = 'bioportal'): SourceBlock {
  return {
    served: 'local',
    pinnable: true,
    sourceSystem: system,
    sourceAcronym: acronym,
    sourceName: name,
  };
}

describe('ontology narrowing helpers', () => {
  it('ranks exact acronym and title matches ahead of partial substring matches', () => {
    const found = [
      ontologyHit('OTHER'),
      ontologyHit('DOID-EXT'),
      ontologyHit('HDO'),
      ontologyHit('DOID'),
      ontologyHit('UNRELATED'),
    ];
    const blocks = [
      sourceBlock('OTHER', 'Comprehensive disease catalog'),
      sourceBlock('DOID-EXT', 'DOID Extended'),
      sourceBlock('HDO', 'Human Disease Ontology'),
      sourceBlock('DOID', 'Disease Ontology'),
      sourceBlock('UNRELATED', 'Plant Traits'),
    ];
    const named = new Map<string, SourceBlock>(blocks.map((block) => [sourceKey(block), block]));

    const { matches, names } = rankOntologyNameMatches('doid', found, named, new Map());
    expect(matches.map((hit) => hit.sourceAcronym)).toEqual(['DOID', 'DOID-EXT']);
    expect(names.get(sourceKey(blocks[3]!))).toBe('Disease Ontology');

    const byWord = rankOntologyNameMatches('disease', found, named, new Map());
    expect(byWord.matches.map((hit) => hit.sourceAcronym)).toEqual(['DOID', 'HDO', 'OTHER']);
  });

  it('fetches paginated ontology rankings concurrently once page one gives an uncapped total', async () => {
    const page1 = Array.from({ length: NARROWING_PAGE }, (_, i) => ontologyHit(`O${i}`));
    const page2 = [ontologyHit('O0'), ontologyHit('O_EXTRA')];
    const search = vi.fn(async ({ page }: { page?: number }): Promise<SearchResponse> => ({
      query: 'melanoma',
      sources: [sourceBlock(page === 1 ? 'O0' : 'O_EXTRA', `Ont ${page}`)],
      results: {
        ontology: {
          totalCount: NARROWING_PAGE + 1,
          countCapped: false,
          page: page ?? 1,
          pageSize: NARROWING_PAGE,
          collection: page === 1 ? page1 : page2,
        },
      },
    }));
    const result = await fetchOntologyPages(
      { search } as unknown as TerminologyClient,
      'melanoma',
      'matches',
      new AbortController().signal,
      () => true,
    );
    expect(search).toHaveBeenCalledTimes(2);
    expect(result?.found).toHaveLength(NARROWING_PAGE + 1);
    expect(result?.found.at(-1)?.sourceAcronym).toBe('O_EXTRA');
  });

  it('keeps source array identity when incoming blocks are identical and evicts oldest boundedSet entries', () => {
    const a = sourceBlock('DOID', 'Disease Ontology');
    const existing = new Map([[sourceKey(a), a]]);
    const current = [a];
    expect(mergeSources(current, [{ ...a }], existing)).toBe(current);

    let held = new Map<string, number>();
    const evicted: string[] = [];
    held = boundedSet(held, 'a', 1, 2, (k) => evicted.push(k));
    held = boundedSet(held, 'b', 2, 2, (k) => evicted.push(k));
    held = boundedSet(held, 'c', 3, 2, (k) => evicted.push(k));
    expect([...held.keys()]).toEqual(['b', 'c']);
    expect(evicted).toEqual(['a']);
  });
});

describe('focusLost', () => {
  it('treats body, ancestor shadow host, and enclosing dialog as lost focus, but preserves real controls', () => {
    const outer = document.createElement('div');
    const shadow = outer.attachShadow({ mode: 'open' });
    const dialog = document.createElement('dialog');
    dialog.open = true;
    const inner = document.createElement('div');
    const insideButton = document.createElement('button');
    const outsideButton = document.createElement('button');
    inner.appendChild(insideButton);
    dialog.appendChild(inner);
    shadow.appendChild(dialog);
    document.body.appendChild(outer);
    document.body.appendChild(outsideButton);

    try {
      (document.activeElement as HTMLElement | null)?.blur?.();
      expect(focusLost(inner)).toBe(true);

      outsideButton.focus();
      expect(focusLost(inner)).toBe(false);

      insideButton.focus();
      expect(focusLost(inner)).toBe(false);

      insideButton.remove();
      expect(focusLost(inner)).toBe(true);

      dialog.tabIndex = -1;
      dialog.focus();
      expect(focusLost(inner)).toBe(true);
    } finally {
      outer.remove();
      outsideButton.remove();
    }
  });
});
