import { describe, expect, it } from 'vitest';
import { hierarchyRows, nodeToExtend } from './hierarchy-rows';
import type { Hierarchy, HierarchyChild, TreeRow } from './search-types';
import { at } from '../../testing/at';

/** Where melanoma sits in a small ontology: disease, then cancer, then melanoma and its two children. */
const child = (iri: string, extra: Partial<HierarchyChild> = {}): HierarchyChild => ({
  termIri: iri,
  termLabel: iri.slice(4),
  hasChildren: false,
  descendantCount: 0,
  ...extra,
});
const tree: Hierarchy = {
  sourceAcronym: 'DOID',
  termIri: 'urn:melanoma',
  termLabel: 'melanoma',
  definition: 'A cell type cancer.',
  path: [{ termIri: 'urn:disease', termLabel: 'disease' }, { termIri: 'urn:cancer' }],
  children: [child('urn:amelanotic', { hasChildren: true, descendantCount: 3 }), child('urn:uveal')],
  childCount: 2,
  descendantCount: 5,
};
const key = (iri: string) => `DOID|${iri}`;
const rows = (
  nodes: ReadonlyMap<string, Hierarchy | null> = new Map(),
  open: readonly string[] = ['urn:melanoma'],
  of: Hierarchy = tree,
) => hierarchyRows(of, 'DOID', nodes, new Set(open.map(key)), key);
const summary = (drawn: ReturnType<typeof rows>) => drawn.map((row) => `${'  '.repeat(row.depth)}${row.label}`);

describe('the rows of a term tree', () => {
  it('draws the path from the root down to the term, and the children of the open term below it', () => {
    const drawn = rows();
    expect(summary(drawn)).toEqual(['disease', '  urn:cancer', '    melanoma', '      amelanotic', '      uveal']);
    expect(drawn.map((row) => [row.self, row.onSpine])).toEqual([
      [false, true],
      [false, true],
      [true, true],
      [false, false],
      [false, false],
    ]);
    expect(drawn.every((row) => row.acronym === 'DOID')).toBe(true);
    expect(drawn[2]).toMatchObject({ key: key('urn:melanoma'), iri: 'urn:melanoma', open: true, loading: false });
  });

  it('keeps the path when the term is closed, and hides only what is below it', () => {
    expect(summary(rows(new Map(), []))).toEqual(['disease', '  urn:cancer', '    melanoma']);
  });

  it('draws a root term with no path at depth zero', () => {
    const { path: _path, ...root } = tree;
    expect(summary(rows(new Map(), ['urn:melanoma'], root))).toEqual(['melanoma', '  amelanotic', '  uveal']);
  });

  it("shows what an open ancestor holds beside the path, and the path's next step once", () => {
    const disease: Hierarchy = {
      sourceAcronym: 'DOID',
      termIri: 'urn:disease',
      termLabel: 'disease',
      children: [child('urn:anemia'), child('urn:cancer', { hasChildren: true, descendantCount: 40 })],
      childCount: 2,
      descendantCount: 50,
    };
    const drawn = rows(new Map([[key('urn:disease'), disease]]), ['urn:disease']);
    expect(summary(drawn)).toEqual(['disease', '  anemia', '  cancer', '    melanoma']);
    expect(drawn[2]).toMatchObject({ onSpine: true, descendantCount: 40, label: 'cancer' });
    expect(at(drawn, 1).onSpine).toBe(false);
  });

  it("keeps the path's next step under an open ancestor whose children are still being read", () => {
    const drawn = rows(new Map(), ['urn:disease']);
    expect(summary(drawn)).toEqual(['disease', '  urn:cancer', '    melanoma']);
    expect(drawn[0]).toMatchObject({ open: true, loading: true });
  });

  it('reads an opened node from what was read for it, the marked term included', () => {
    const narrowed: Hierarchy = { ...tree, children: [child('urn:uveal')], childCount: 9 };
    const drawn = rows(new Map([[key('urn:melanoma'), narrowed]]));
    expect(summary(drawn).slice(3)).toEqual(['      uveal']);
    expect(drawn[2]).toMatchObject({ shown: 1, total: 9, hasChildren: true });
  });

  it('draws a node whose read found nothing as open and empty', () => {
    const drawn = rows(new Map([[key('urn:melanoma'), null]]));
    expect(summary(drawn)).toHaveLength(3);
    expect(drawn[2]).toMatchObject({ open: true, loading: false, shown: 0, total: 0 });
  });

  it('says a node has children when its parent says so, when it counts some, or when the path runs on', () => {
    const drawn = rows();
    expect(drawn.map((row) => row.hasChildren)).toEqual([true, true, true, true, false]);
    const { path: _path, ...root } = tree;
    const leaf: Hierarchy = { ...root, children: [], childCount: 0 };
    expect(at(rows(new Map(), [], leaf), 0).hasChildren).toBe(false);
  });

  it("takes a child's counts, links and definition from its parent", () => {
    const links = { landingPage: 'https://example.org/amelanotic' };
    const withLinks: Hierarchy = {
      ...tree,
      links: { landingPage: 'https://example.org/melanoma' },
      children: [child('urn:amelanotic', { descendantCount: 3, links, definition: 'Without pigment.' })],
    };
    const drawn = rows(new Map(), ['urn:melanoma'], withLinks);
    expect(drawn[3]).toMatchObject({ descendantCount: 3, links, definition: 'Without pigment.' });
    expect(drawn[2]).toMatchObject({
      descendantCount: 5,
      links: withLinks.links,
      definition: 'A cell type cancer.',
      shown: 1,
      total: 2,
    });
    expect(drawn[0]).toMatchObject({ descendantCount: 0, definition: undefined, shown: 0, total: 0 });
  });

  it('places each row among its siblings, counting the children an open node has not shown yet', () => {
    const capped: Hierarchy = { ...tree, childCount: 7 };
    const drawn = rows(new Map(), ['urn:melanoma'], capped);
    expect(drawn.map((row) => [row.position, row.setSize])).toEqual([
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 7],
      [2, 7],
    ]);
  });

  it('counts every child an open parent has, and only the rows drawn under a closed one', () => {
    const disease: Hierarchy = {
      sourceAcronym: 'DOID',
      termIri: 'urn:disease',
      termLabel: 'disease',
      children: [child('urn:anemia'), child('urn:cancer'), child('urn:fever')],
      childCount: 30,
      descendantCount: 50,
    };
    const drawn = rows(new Map([[key('urn:disease'), disease]]), ['urn:disease', 'urn:melanoma']);
    expect(summary(drawn)).toEqual([
      'disease',
      '  anemia',
      '  cancer',
      '    melanoma',
      '      amelanotic',
      '      uveal',
      '  fever',
    ]);
    expect(drawn.map((row) => [row.position, row.setSize])).toEqual([
      [1, 1],
      [1, 30],
      [2, 30],
      [1, 1],
      [1, 2],
      [2, 2],
      [3, 30],
    ]);
  });

  it("counts the path's next step among an open ancestor's siblings when it is not among the children read", () => {
    const disease: Hierarchy = {
      sourceAcronym: 'DOID',
      termIri: 'urn:disease',
      termLabel: 'disease',
      children: [child('urn:anemia')],
      childCount: 1,
      descendantCount: 50,
    };
    const drawn = rows(new Map([[key('urn:disease'), disease]]), ['urn:disease']);
    expect(summary(drawn)).toEqual(['disease', '  anemia', '  urn:cancer', '    melanoma']);
    expect(drawn.map((row) => [row.position, row.setSize])).toEqual([
      [1, 1],
      [1, 2],
      [2, 2],
      [1, 1],
    ]);
  });

  it.each(['urn:carcinoma', 'urn:melanoma'])(
    'draws the path through %s, which has a parent beside the path that was opened first',
    (shared) => {
      const deep: Hierarchy = {
        ...tree,
        path: [
          { termIri: 'urn:disease', termLabel: 'disease' },
          { termIri: 'urn:cancer', termLabel: 'cancer' },
          { termIri: 'urn:carcinoma', termLabel: 'carcinoma' },
        ],
      };
      const opened = (iri: string, children: HierarchyChild[]): Hierarchy => ({
        ...deep,
        termIri: iri,
        termLabel: iri.slice(4),
        path: [],
        children,
        childCount: children.length,
      });
      const nodes = new Map([
        [key('urn:disease'), opened('urn:disease', [child('urn:anemia', { hasChildren: true }), child('urn:cancer')])],
        [key('urn:anemia'), opened('urn:anemia', [child(shared)])],
      ]);
      const drawn = rows(nodes, ['urn:disease', 'urn:anemia'], deep);
      expect(summary(drawn)).toEqual(['disease', '  anemia', '  cancer', '    carcinoma', '      melanoma']);
      expect(drawn.filter((row) => row.self)).toEqual([
        expect.objectContaining({ iri: 'urn:melanoma', onSpine: true }),
      ]);
    },
  );

  it('draws a child the source gives no label by its IRI', () => {
    const { termLabel: _label, ...uveal } = child('urn:uveal');
    const unlabelled: Hierarchy = { ...tree, children: [uveal] };
    expect(summary(rows(new Map(), ['urn:melanoma'], unlabelled))).toContain('      urn:uveal');
  });

  it('draws a term once when the same IRI appears twice', () => {
    const repeated: Hierarchy = { ...tree, children: [child('urn:uveal'), child('urn:uveal')] };
    expect(summary(rows(new Map(), ['urn:melanoma'], repeated))).toHaveLength(4);
  });
});

describe('the node a scroll to the foot of a tree reads on in', () => {
  /** A row as the choice reads one: where it sits, whether it is open, and how many children it has. */
  const node = (key: string, depth: number, shown = 0, total = 0, open = total > 0): TreeRow =>
    ({ key, depth, open, shown, total }) as TreeRow;

  it('reads on in a parent whose last child ends the tree, past an open child above it', () => {
    // The parent's list runs to the foot of the tree. A child above its end still has children
    // left, but the author has scrolled past the end of that child's list, not to it.
    const drawn = [node('parent', 0, 3, 9), node('a', 1, 1, 5), node('a1', 2), node('b', 1), node('c', 1)];
    expect(nodeToExtend(drawn, () => false)?.key).toBe('parent');
  });

  it('reads on in the deepest list that ends at the foot of the tree', () => {
    const drawn = [node('parent', 0, 2, 9), node('a', 1), node('b', 1, 1, 5), node('b1', 2)];
    expect(nodeToExtend(drawn, () => false)?.key).toBe('b');
  });

  it('passes over a node whose pages ran dry, and reads on in none where none is left', () => {
    const drawn = [node('parent', 0, 2, 9), node('a', 1), node('b', 1, 1, 5), node('b1', 2)];
    expect(nodeToExtend(drawn, (row) => row.key === 'b')?.key).toBe('parent');
    expect(nodeToExtend([node('parent', 0, 2, 2), node('a', 1), node('b', 1)], () => false)).toBeUndefined();
    expect(nodeToExtend([], () => false)).toBeUndefined();
  });
});
