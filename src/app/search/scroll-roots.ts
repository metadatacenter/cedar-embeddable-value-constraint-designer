/**
 * The document and every shadow root around a node, each of which has to be listened to for scrolls.
 *
 * A scroll event does not leave the shadow root it happens in, so a listener on the document alone
 * misses a component's own scrolling and any in a host's shadow root, such as the designer's dialog.
 */
export function scrollRootsAround(from: Node): readonly (Document | ShadowRoot)[] {
  const roots: (Document | ShadowRoot)[] = [];
  let root = from.getRootNode();
  while (root instanceof ShadowRoot) {
    roots.push(root);
    root = root.host.getRootNode();
  }
  // A detached tree ends in no document, and the page's own is the one that scrolls.
  roots.push(root instanceof Document ? root : document);
  return roots;
}
