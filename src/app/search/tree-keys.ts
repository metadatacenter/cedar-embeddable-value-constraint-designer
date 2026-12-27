/** The entries of a drawn tree, in the order they stand. */
export function treeItems(tree: Element): HTMLElement[] {
  return [...tree.querySelectorAll<HTMLElement>('[role="treeitem"]')];
}

/**
 * Moves through a tree as its keys do in every tree: up and down by one, Home and End to its ends,
 * right to open a term or step into it, and left to close a term or step out of it.
 *
 * The tree is one Tab stop, so these keys are the way to every term but the one it stops on. The
 * entries say their level and whether they are open, and that is all that is read here. `toggle`
 * opens or closes the entry the key was pressed on. A tree whose terms do not close passes `closes`
 * as false.
 */
export function moveInTree(event: KeyboardEvent, toggle: () => void, closes = true): boolean {
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const tree = event.target instanceof Element ? event.target.closest('[role="tree"]') : null;
  if (tree === null) return false;
  const items = treeItems(tree);
  const at = items.findIndex((item) => item === event.target);
  const item = items[at];
  if (item === undefined) return false;
  const level = (entry: HTMLElement): number => Number(entry.getAttribute('aria-level') ?? 1);
  const expanded = item.getAttribute('aria-expanded');
  const go = (to: HTMLElement | undefined): void => to?.focus();
  switch (event.key) {
    case 'ArrowDown':
      go(items[at + 1]);
      break;
    case 'ArrowUp':
      go(items[at - 1]);
      break;
    case 'Home':
      go(items[0]);
      break;
    case 'End':
      go(items.at(-1));
      break;
    case 'ArrowRight': {
      const next = items[at + 1];
      if (expanded === 'false') toggle();
      else if (expanded === 'true' && next !== undefined && level(next) > level(item)) go(next);
      break;
    }
    case 'ArrowLeft':
      if (expanded === 'true' && closes) toggle();
      else
        go(
          items
            .slice(0, at)
            .reverse()
            .find((entry) => level(entry) < level(item)),
        );
      break;
    default:
      return false;
  }
  event.preventDefault();
  event.stopPropagation();
  return true;
}
