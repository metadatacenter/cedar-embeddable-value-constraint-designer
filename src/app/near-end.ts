import { DestroyRef, Directive, ElementRef, inject, output } from '@angular/core';

/**
 * Reports a scroll that brings the end of a list within a screenful of view.
 *
 * Bound in the template as `(scroll)`, every scrolled pixel ran the picker's change detection, and
 * with it the bindings of every row on screen, although only a scroll near the end asks for
 * anything. A listener added here is not one of the template's, so a scroll elsewhere in the list
 * runs no change detection, and only the scroll that reaches the last screenful is passed on.
 */
@Directive({ selector: '[cetpNearEnd]' })
export class NearEnd {
  /** The scroll event, emitted only while less than a screenful of the list is left below it. */
  readonly cetpNearEnd = output<Event>();

  constructor() {
    const list: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const scrolled = (event: Event) => {
      if (list.scrollHeight - list.scrollTop - list.clientHeight < list.clientHeight) this.cetpNearEnd.emit(event);
    };
    list.addEventListener('scroll', scrolled, { passive: true });
    inject(DestroyRef).onDestroy(() => list.removeEventListener('scroll', scrolled));
  }
}
