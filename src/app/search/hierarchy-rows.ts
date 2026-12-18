import type { Hierarchy, HierarchyChild, TreeRow } from './search-types';

/** Project loaded hierarchy state into visible rows, preserving the selected term's ancestry. */
export function hierarchyRows(
  tree: Hierarchy,
  acronym: string,
  nodes: ReadonlyMap<string, Hierarchy | null>,
  openNodes: ReadonlySet<string>,
  nodeKey: (iri: string) => string,
): readonly TreeRow[] {
  const spine = [...(tree.path ?? []).map((step) => step.termIri), tree.termIri];
  const onPath = new Set(spine);
  const rows: Omit<TreeRow, 'position' | 'setSize'>[] = [];
  const visited = new Set<string>();

  // `known` is what the node's parent already said about it, which is everything a row needs to
  // draw before the node is opened: reading the node to learn whether it can be opened would make
  // a closed tree fetch every branch of itself.
  const walk = (iri: string, label: string, depth: number, onSpine: boolean, known?: HierarchyChild): void => {
    const key = nodeKey(iri);
    // A term is drawn once, and a term on the path is drawn on the path. A term with two parents
    // is reached under both, and drawing it under an opened parent beside the path claimed it
    // there: the path stopped short of it, and the term the tree is about was not drawn at all.
    if (visited.has(key) || (!onSpine && onPath.has(iri))) return;
    visited.add(key);
    // The node's own entry first, and the tree only as the term's opening state: narrowing or
    // extending a node writes to `nodes`, and reading the marked term from `tree` instead left
    // the one node an author is most likely to narrow showing what it held before they did.
    const held = nodes.has(key) ? nodes.get(key) : iri === tree.termIri ? tree : undefined;
    const children = held === undefined ? undefined : (held?.children ?? []);
    const open = openNodes.has(key);
    rows.push({
      key,
      iri,
      label,
      depth,
      acronym,
      self: iri === tree.termIri,
      onSpine,
      open,
      loading: open && children === undefined,
      // A node on the spine always has something below it — the next step of the path — whatever
      // else is known about it.
      hasChildren: (onSpine && iri !== tree.termIri) || known?.hasChildren === true || (held?.childCount ?? 0) > 0,
      descendantCount: known?.descendantCount ?? held?.descendantCount ?? 0,
      shown: held?.children?.length ?? 0,
      total: held?.childCount ?? 0,
      links: known?.links ?? held?.links,
      definition: known?.definition ?? (iri === tree.termIri ? tree.definition : undefined),
    });
    const next = onSpine ? (spine[spine.indexOf(iri) + 1] ?? null) : null;
    // The path always continues. Closing an ancestor hides what stands beside the path, not the
    // path itself: a tree that collapsed to its root would lose the term the panel is about.
    if (!open) {
      if (next !== null) {
        walk(next, spineLabel(tree, next), depth + 1, true);
      }
      return;
    }
    const seen = new Set<string>();
    for (const child of children ?? []) {
      seen.add(child.termIri);
      // A term without a label is drawn by its IRI, as a step of the path without one is.
      walk(child.termIri, child.termLabel ?? child.termIri, depth + 1, child.termIri === next, child);
    }
    // Also while an opened ancestor's children are still being read.
    if (next !== null && !seen.has(next)) {
      walk(next, spineLabel(tree, next), depth + 1, true);
    }
  };

  const [root] = spine;
  if (root !== undefined) walk(root, spineLabel(tree, root), 0, true);
  return placed(rows);
}

/**
 * The node whose list of children an author has scrolled to the end of, where it has more to read.
 *
 * The lists that end at the foot of the tree are those of the last row and of each row above it
 * that contains it. The deepest of them ends first, so it is the one reached. `drained` excludes a
 * node whose next page brought nothing new, which a server that miscounts a node's children can
 * leave short of its count indefinitely.
 */
export function nodeToExtend(rows: readonly TreeRow[], drained: (row: TreeRow) => boolean): TreeRow | undefined {
  let above = Number.POSITIVE_INFINITY;
  for (const row of [...rows].reverse()) {
    if (row.depth >= above) continue;
    above = row.depth;
    if (row.open && row.total > row.shown && !drained(row)) return row;
  }
  return undefined;
}

/**
 * Places each row among its siblings. The rows are in the order the walk drew them, so a row's
 * parent is the last row drawn one level above it.
 */
function placed(rows: readonly Omit<TreeRow, 'position' | 'setSize'>[]): readonly TreeRow[] {
  const latestAt: number[] = [];
  const drawn = new Map<number, number>();
  // A row's parent is drawn before it, so a row below the top always finds one.
  const places = rows.map((row, index) => {
    const parent = row.depth === 0 ? -1 : (latestAt[row.depth - 1] ?? -1);
    latestAt[row.depth] = index;
    const position = (drawn.get(parent) ?? 0) + 1;
    drawn.set(parent, position);
    return { row, parent, position };
  });
  return places.map(({ row, parent, position }) => {
    const above = parent < 0 ? undefined : rows[parent];
    const reported = above?.open ? above.total : 0;
    return { ...row, position, setSize: Math.max(drawn.get(parent) ?? position, reported) };
  });
}

function spineLabel(tree: Hierarchy, iri: string): string {
  if (iri === tree.termIri) {
    return tree.termLabel;
  }
  return (tree.path ?? []).find((step) => step.termIri === iri)?.termLabel ?? iri;
}
