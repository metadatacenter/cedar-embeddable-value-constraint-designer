import { afterEveryRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/** Show the complete name without changing its single-line value or Enter behavior. */
@Directive({ selector: 'textarea[cevcdWrappingName]', host: { 'aria-multiline': 'false' } })
export class WrappingNameDirective {
  constructor() {
    const element = inject<ElementRef<HTMLTextAreaElement>>(ElementRef).nativeElement;
    const nativeSizing =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content');
    let previous = '';
    const resize = () => {
      if (nativeSizing) return;
      const width = element.getBoundingClientRect().width;
      if (!width) return;
      const key = `${width}:${element.value}`;
      if (key === previous) return;
      previous = key;
      element.rows = 1;
      const style = getComputedStyle(element);
      const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const line = parseFloat(style.lineHeight);
      if (line > 0) element.rows = Math.max(1, Math.ceil((element.scrollHeight - padding) / line));
    };
    const input = () => {
      const start = element.selectionStart;
      const before = element.value.slice(0, start).replace(/[\r\n]/g, '');
      const value = element.value.replace(/[\r\n]/g, '');
      if (value !== element.value) {
        element.value = value;
        element.setSelectionRange(before.length, before.length);
      }
      resize();
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
    };
    element.addEventListener('input', input, true);
    element.addEventListener('keydown', keydown);
    const observer = nativeSizing || typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
    observer?.observe(element);
    if (!nativeSizing) {
      afterEveryRender({
        earlyRead: () => {
          const width = element.getBoundingClientRect().width;
          if (!width) return null;
          const key = `${width}:${element.value}`;
          if (key === previous) return null;
          return key;
        },
        write: (key) => {
          if (!key) return false;
          previous = key;
          element.rows = 1;
          return true;
        },
        mixedReadWrite: (reset) => {
          if (!reset) return;
          const style = getComputedStyle(element);
          const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
          const line = parseFloat(style.lineHeight);
          if (line > 0) element.rows = Math.max(1, Math.ceil((element.scrollHeight - padding) / line));
        },
      });
    }
    inject(DestroyRef).onDestroy(() => {
      observer?.disconnect();
      element.removeEventListener('input', input, true);
      element.removeEventListener('keydown', keydown);
    });
  }
}
