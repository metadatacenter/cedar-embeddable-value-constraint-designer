/**
 * Whether keyboard focus fell away to nothing (or to the page body, a shadow host whose shadow
 * root holds no active control, or an enclosing dialog element) rather than resting on another
 * interactive control the author moved to.
 */
export function focusLost(within: HTMLElement): boolean {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  if (active === null || !active.isConnected || active === document.body || active === document.documentElement) {
    return true;
  }
  let node: Node | null = within;
  while (node !== null) {
    if (node === active && node instanceof Element && (node.shadowRoot !== null || node.tagName === 'DIALOG')) {
      return true;
    }
    node = node.parentNode ?? (typeof ShadowRoot !== 'undefined' && node instanceof ShadowRoot ? node.host : null);
  }
  return false;
}
