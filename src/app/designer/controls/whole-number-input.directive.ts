import { Directive, ElementRef, effect, inject, input } from '@angular/core';

/**
 * Keeps a native `<input type="number">` in sync with a nullable numeric draft value without
 * erasing malformed text (`validity.badInput`, such as `"1e"` or `"--5"`) while the author edits
 * it, while still clearing or updating the box when the draft is reset or loaded externally.
 */
@Directive({ selector: 'input[cevcdWholeNumber]' })
export class WholeNumberInputDirective {
  readonly cevcdWholeNumber = input<number | null>(null);

  constructor() {
    const inputEl = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
    effect(() => {
      const value = this.cevcdWholeNumber();
      if (typeof value === 'number' && Number.isNaN(value)) {
        if (inputEl.validity?.badInput) return;
        return;
      }
      const next = value === null ? '' : String(value);
      if (inputEl.value !== next || inputEl.validity?.badInput) {
        inputEl.value = next;
      }
    });
  }
}
