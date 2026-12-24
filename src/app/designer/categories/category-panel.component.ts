import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  untracked,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { CevcdCategory, CevcdCategorySource, CevcdCategoryState } from '../../cevcd-public-api';
import { Localizer } from '../../i18n/localization';
import { Icon } from '../../icon';

/** The most categories the search lists at once. Typing more narrows them. */
const MOST_MATCHES = 10;

/**
 * The Categories tab: the categories the stored value constraint has, which the author adds and
 * removes. The host makes each change as it is asked for, so none of them edits the draft. The tab
 * reads the categories each time it opens.
 */
@Component({
  selector: 'cevcd-category-panel',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './category-panel.component.html',
  styleUrl: './category-panel.component.scss',
})
export class CategoryPanelComponent {
  private readonly localizer = inject(Localizer);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly source = input.required<CevcdCategorySource>();
  /** The draft's identifier, or null while it has none. */
  readonly artifactId = input.required<string | null>();

  readonly state = signal<CevcdCategoryState | null>(null);
  /** Whether the draft is not a stored artifact yet, so there is nothing to give a category. */
  readonly unsaved = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  /** The change just made, read out by a screen reader. */
  readonly said = signal('');

  readonly query = signal('');
  readonly open = signal(false);
  readonly highlighted = signal(0);

  /** Nothing is changed while an answer is awaited, or after a failure left what is shown in doubt. */
  readonly blocked = computed(() => this.busy() || this.error() !== null);
  readonly matches = computed<readonly CevcdCategory[]>(() => {
    const words = this.query().trim().toLocaleLowerCase();
    if (!words) return [];
    return (this.state()?.available ?? [])
      .filter((category) => category.label.toLocaleLowerCase().includes(words))
      .slice(0, MOST_MATCHES);
  });
  readonly expanded = computed(() => this.open() && this.matches().length > 0);
  readonly noMatches = computed(() => this.open() && this.query().trim() !== '' && !this.matches().length);
  readonly noneUsable = computed(() => {
    const state = this.state();
    return !!state?.editable && !state.available.length && !state.attached.length;
  });

  private reading: AbortController | null = null;
  /** Counts the artifacts and sources shown, so that an answer about an earlier one is ignored. */
  private generation = 0;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.abandon());
    effect(() => {
      this.source();
      this.artifactId();
      untracked(() => {
        this.abandon();
        this.state.set(null);
        this.unsaved.set(false);
        this.busy.set(false);
        this.error.set(null);
        this.said.set('');
        this.clearSearch();
        void this.load();
      });
    });
  }

  private abandon(): void {
    this.generation++;
    this.reading?.abort();
    this.reading = null;
  }

  async load(): Promise<void> {
    if (this.busy()) return;
    const id = this.artifactId();
    if (!id) {
      this.unsaved.set(true);
      return;
    }
    const controller = new AbortController();
    this.reading = controller;
    await this.settle(() => this.source().load(id, { signal: controller.signal }));
  }

  add(category: CevcdCategory): Promise<void> {
    this.clearSearch();
    return this.change((source, id) => source.add(id, category.id), 'add', category);
  }
  remove(category: CevcdCategory): Promise<void> {
    return this.change((source, id) => source.remove(id, category.id), 'remove', category);
  }

  private async change(
    ask: (source: CevcdCategorySource, id: string) => Promise<CevcdCategoryState>,
    kind: 'add' | 'remove',
    category: CevcdCategory,
  ): Promise<void> {
    const id = this.artifactId();
    if (!id || this.blocked()) return;
    const before = this.state()?.attached ?? [];
    this.said.set('');
    if (await this.settle(() => ask(this.source(), id))) {
      const afterIds = new Set((this.state()?.attached ?? []).map((item) => item.id));
      const replaced = kind === 'add' ? before.filter((item) => !afterIds.has(item.id)) : [];
      this.said.set(
        replaced.length > 0
          ? this.localizer.t('categories.replaced', {
              previous: replaced.map((item) => item.label).join(', '),
              name: category.label,
            })
          : this.localizer.t(kind === 'add' ? 'categories.added' : 'categories.removed', { name: category.label }),
      );
    }
    this.keepFocus();
  }

  /** Shows what the host answers, and returns whether it answered about what is still shown. */
  private async settle(ask: () => Promise<CevcdCategoryState | null>): Promise<boolean> {
    const generation = this.generation;
    this.busy.set(true);
    this.error.set(null);
    try {
      const state = await ask();
      if (generation !== this.generation) return false;
      this.state.set(state);
      this.unsaved.set(state === null);
      return true;
    } catch (failure) {
      if (generation === this.generation) this.error.set(failure instanceof Error ? failure.message : String(failure));
      return false;
    } finally {
      if (generation === this.generation) this.busy.set(false);
    }
  }

  /**
   * A change disables the controls while it runs and removes the button of a category it removes, so
   * focus is given back once its outcome is drawn. It goes to the search rather than to another
   * category's button, where a second press of the key would remove that category too.
   */
  private keepFocus(): void {
    afterNextRender(
      () => {
        const root = this.host.nativeElement;
        const focused = (root.getRootNode() as Document | ShadowRoot).activeElement;
        if (focused && focused !== document.body && !focused.matches(':disabled')) return;
        const usable = (selector: string) => root.querySelector<HTMLElement>(`${selector}:not(:disabled)`);
        (usable('input') ?? usable('button'))?.focus();
      },
      { injector: this.injector },
    );
  }

  private clearSearch(): void {
    this.query.set('');
    this.open.set(false);
    this.highlighted.set(0);
  }
  search(text: string): void {
    this.query.set(text);
    this.open.set(true);
    this.highlighted.set(0);
  }
  onSearchKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.open.set(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.open.set(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.highlighted.update((at) => Math.max(0, Math.min(this.matches().length - 1, at + step)));
    } else if (event.key === 'Enter' && this.open()) {
      event.preventDefault();
      const match = this.matches()[this.highlighted()];
      if (match) void this.add(match);
    }
  }
}
