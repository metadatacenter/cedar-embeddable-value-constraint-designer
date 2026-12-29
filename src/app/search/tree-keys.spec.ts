import { afterEach, describe, expect, it, vi } from 'vitest';
import { moveInTree, treeItems } from './tree-keys';

describe('the keys of a tree', () => {
  let tree: HTMLElement;
  const toggle = vi.fn();

  /** Each entry is its level, its name and, where it has terms under it, whether it is open. */
  function draw(...entries: readonly [level: number, name: string, open?: boolean][]): void {
    tree = document.createElement('ol');
    tree.setAttribute('role', 'tree');
    for (const [level, name, open] of entries) {
      const item = document.createElement('button');
      item.setAttribute('role', 'treeitem');
      item.setAttribute('aria-level', String(level));
      if (open !== undefined) item.setAttribute('aria-expanded', String(open));
      item.textContent = name;
      tree.append(item);
    }
    document.body.append(tree);
  }

  afterEach(() => {
    tree.remove();
    toggle.mockReset();
  });

  const on = () => document.activeElement?.textContent;
  function press(from: string, key: string, init: KeyboardEventInit = {}, closes?: boolean) {
    const item = treeItems(tree).find((entry) => entry.textContent === from)!;
    item.focus();
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    let used = false;
    tree.addEventListener('keydown', (heard) => (used = moveInTree(heard, toggle, closes)), { once: true });
    item.dispatchEvent(event);
    return { used, prevented: event.defaultPrevented };
  }

  it('moves up and down by one, and stays at either end', () => {
    draw([1, 'a', true], [2, 'b'], [2, 'c']);
    press('a', 'ArrowDown');
    expect(on()).toBe('b');
    press('b', 'ArrowUp');
    expect(on()).toBe('a');
    press('a', 'ArrowUp');
    expect(on()).toBe('a');
    press('c', 'ArrowDown');
    expect(on()).toBe('c');
  });

  it('goes to either end', () => {
    draw([1, 'a', true], [2, 'b'], [2, 'c']);
    press('b', 'End');
    expect(on()).toBe('c');
    press('b', 'Home');
    expect(on()).toBe('a');
  });

  it('opens a closed term on Right, and steps into an open one', () => {
    draw([1, 'a', true], [2, 'b', false], [2, 'c']);
    press('b', 'ArrowRight');
    expect(toggle).toHaveBeenCalledOnce();
    expect(on()).toBe('b');
    press('a', 'ArrowRight');
    expect(on()).toBe('b');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('does nothing on Right at a leaf, or at an open term whose terms are not drawn yet', () => {
    draw([1, 'a', true], [1, 'b'], [1, 'c', true]);
    for (const name of ['a', 'b', 'c']) {
      press(name, 'ArrowRight');
      expect(on()).toBe(name);
    }
    expect(toggle).not.toHaveBeenCalled();
  });

  it('closes an open term on Left, and steps out of any other', () => {
    draw([1, 'a', true], [2, 'b', true], [3, 'c'], [2, 'd', false]);
    press('b', 'ArrowLeft');
    expect(toggle).toHaveBeenCalledOnce();
    press('c', 'ArrowLeft');
    expect(on()).toBe('b');
    press('d', 'ArrowLeft');
    expect(on()).toBe('a');
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('steps out on Left where the terms do not close', () => {
    draw([1, 'a', true], [2, 'b', true]);
    press('b', 'ArrowLeft', {}, false);
    expect(on()).toBe('a');
    expect(toggle).not.toHaveBeenCalled();
  });

  it('uses the keys it knows and no others', () => {
    draw([1, 'a'], [1, 'b']);
    expect(press('a', 'ArrowDown')).toEqual({ used: true, prevented: true });
    expect(press('a', 'Enter')).toEqual({ used: false, prevented: false });
    expect(press('a', 'Tab')).toEqual({ used: false, prevented: false });
    for (const held of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
      { isComposing: true },
    ])
      expect(press('a', 'ArrowDown', held)).toEqual({ used: false, prevented: false });
  });

  it('leaves a key pressed on something that is not a term', () => {
    draw([1, 'a']);
    const twist = document.createElement('button');
    tree.append(twist);
    const event = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
    let used = true;
    tree.addEventListener('keydown', (heard) => (used = moveInTree(heard, toggle)), { once: true });
    twist.dispatchEvent(event);
    expect(used).toBe(false);
  });
});
