import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';

/** The control with focus, inside however many shadow roots. */
function deepestActiveElement(): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

/**
 * Asks before a dialog closes on edits that have not been applied.
 *
 * Render it while the answer is awaited. It opens over the dialog it stands in, starts at the button
 * that keeps the edits, and gives focus back to where it was if they are kept. The template designer
 * asks the same question over its own term dialogs. The designer's stylesheet, whose shadow root it
 * renders in, holds its styles with those of the other dialogs.
 */
@Component({
  selector: 'cevcd-discard-question',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog
      #dialog
      role="alertdialog"
      class="vc-confirm-dialog vc-discard-question"
      aria-labelledby="vc-discard-title"
      aria-describedby="vc-discard-message"
      (cancel)="cancel($event)"
      (close)="keep()"
      (keydown)="keydown($event)"
    >
      <h4 id="vc-discard-title">{{ 'discardQuestion.title' | translate }}</h4>
      <p id="vc-discard-message">{{ message() }}</p>
      <div class="vc-dialog-actions">
        <button type="button" class="discard" (click)="discard()">{{ 'discardQuestion.discard' | translate }}</button>
        <button #keepButton type="button" class="vc-btn-primary keep" (click)="keep()">
          {{ 'discardQuestion.keep' | translate }}
        </button>
      </div>
    </dialog>
  `,
})
export class DiscardQuestionComponent {
  /** What would be lost. */
  readonly message = input.required<string>();
  readonly kept = output<void>();
  readonly discarded = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly keepButton = viewChild.required<ElementRef<HTMLButtonElement>>('keepButton');
  private readonly before = deepestActiveElement();
  private readonly injector = inject(Injector);
  private answered = false;

  constructor() {
    this.askAfterRender();
    inject(DestroyRef).onDestroy(() => (this.answered = true));
  }

  keep(): void {
    if (!this.answer()) return;
    this.kept.emit();
    // The browser can force this dialog and the one under it closed together. The one under it then
    // asks again before this question has gone, and leaving it in place would hold a closed dialog.
    this.askAfterRender();
    if (this.before instanceof HTMLElement) this.before.focus({ preventScroll: true });
  }

  discard(): void {
    if (this.answer()) this.discarded.emit();
  }

  /** The browser's own request to close keeps the edits, as Escape does. */
  cancel(event: Event): void {
    event.preventDefault();
    this.keep();
  }

  /** Its keys are its own. The dialog it stands in would take Escape as a second request to close. */
  keydown(event: KeyboardEvent): void {
    event.stopPropagation();
    if (event.key !== 'Escape' || event.isComposing) return;
    event.preventDefault();
    this.keep();
  }

  /** Opens the question if the dialog it stands in is still waiting for an answer once it has rendered. */
  private askAfterRender(): void {
    afterNextRender(
      () => {
        this.answered = false;
        const dialog = this.dialog().nativeElement;
        // jsdom has no modal dialogs, and a question it cannot open is still in the tree to answer.
        if (typeof dialog.showModal === 'function') dialog.showModal();
        this.keepButton().nativeElement.focus();
      },
      { injector: this.injector },
    );
  }

  /** Answers once. Closing the dialog reports itself too. */
  private answer(): boolean {
    if (this.answered) return false;
    this.answered = true;
    const dialog = this.dialog().nativeElement;
    if (dialog.open) dialog.close();
    return true;
  }
}
