import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Icon } from '../icon';
import { Localizer } from '../i18n/localization';
import { readClassRecord } from './constraint-metadata';
import { validIri } from './constraint-validation';
import { scrollRootsAround } from './scroll-roots';
import { isClassHit, type ClassHit } from './search-types';
import { selectorOf, sourceKey, type SourceRef } from './source-key';
import { TerminologyClient } from './terminology-client';

/** How many terms the list offers, and how long typing pauses before it is asked for. */
const SUGGESTIONS = 8;
const PAUSE = 250;
/** How many excluded terms are looked up at once, so a long list does not flood the server. */
const LOOKUPS = 4;
/** The least room under the box the list opens in, before it opens above. */
const LEAST_ROOM = 160;

let boxes = 0;

/**
 * The terms an ontology constraint leaves out, and the box that adds one.
 *
 * A constraint records a term by its web address. An author knows it by its name, so the box finds
 * terms in the constraint's own ontology and release as a name is typed, and each excluded term is
 * shown by the name that release gives it. An address can be typed as well.
 */
@Component({
  imports: [Icon],
  selector: 'cetp-term-exclusions',
  templateUrl: './term-exclusions.html',
  styleUrl: './term-exclusions.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TermExclusions {
  protected readonly localizer = inject(Localizer);
  private readonly client = inject(TerminologyClient);
  private readonly injector = inject(Injector);

  /** The table's key for the row, by which it finds this box again. */
  readonly key = input.required<number>();
  readonly exclusions = input.required<readonly string[]>();
  readonly source = input.required<SourceRef>();
  readonly release = input<string | undefined>();
  readonly endpoint = input<string | null | undefined>();
  readonly readOnly = input(false);
  /** Whether terms can be found by name. A value set's cannot, so its box takes addresses alone. */
  readonly named = input(true);
  /** What is typed and not yet added. The table holds it, so it outlives the row's details closing. */
  readonly typed = input('');
  readonly error = input<string | undefined>();

  readonly typedChange = output<string>();
  /** The address of a term to exclude, or what was typed where it identifies none. */
  readonly added = output<string>();
  readonly removed = output<string>();

  protected readonly listId = `cetp-exclusion-list-${++boxes}`;
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private readonly popup = viewChild<ElementRef<HTMLElement>>('popup');

  /** The terms found for `foundFor`, less those already excluded. */
  private readonly found = signal<readonly ClassHit[]>([]);
  private readonly foundFor = signal<string | null>(null);
  private readonly listing = signal(false);
  protected readonly active = signal(0);
  protected readonly offered = computed<readonly ClassHit[]>(() => {
    const excluded = new Set(this.exclusions());
    return this.found().filter((hit) => !excluded.has(hit.termIri));
  });
  protected readonly open = computed(() => this.listing() && this.offered().length > 0);
  protected readonly activeId = computed(() =>
    this.open() && this.active() >= 0 ? this.optionId(this.active()) : null,
  );

  private pause: ReturnType<typeof setTimeout> | undefined;
  private inFlight: AbortController | undefined;
  private roots: readonly (Document | ShadowRoot)[] = [];

  /** The names of excluded terms, by address. Another source or release can name one differently, and starts afresh. */
  private readonly names = linkedSignal<string, ReadonlyMap<string, string>>({
    source: () => JSON.stringify([sourceKey(this.source()), this.release() ?? null, this.endpoint() ?? null]),
    computation: () => new Map(),
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => this.close());
    effect((onCleanup) => {
      const ref = this.source();
      const release = this.release();
      const wanted = this.named() && this.endpoint() ? this.exclusions() : [];
      const missing = wanted.filter((iri) => !untracked(this.names).has(iri));
      if (missing.length === 0) return;
      const controller = new AbortController();
      onCleanup(() => controller.abort());
      const queue = [...missing];
      const next = async (): Promise<void> => {
        for (let iri = queue.shift(); iri !== undefined && !controller.signal.aborted; iri = queue.shift()) {
          try {
            const record = await readClassRecord(this.client, ref, iri, release, controller.signal);
            if (record?.hit && !controller.signal.aborted) this.name(iri, record.hit.termLabel);
          } catch {
            // The address stands in for a name that could not be read.
          }
        }
      };
      for (let lane = 0; lane < Math.min(LOOKUPS, missing.length); lane++) void next();
    });
    effect(() => {
      if (this.open()) afterNextRender(() => this.show(), { injector: this.injector });
    });
    // Each term added pushes the box down by a row, and out of a table that scrolls.
    effect(() => {
      this.exclusions();
      afterNextRender(
        () => {
          const box = this.box()?.nativeElement;
          if (box?.matches(':focus')) box.scrollIntoView({ block: 'nearest' });
        },
        { injector: this.injector },
      );
    });
  }

  private name(iri: string, label: string): void {
    this.names.update((names) => new Map(names).set(iri, label));
  }

  protected nameOf(iri: string): string | undefined {
    return this.names().get(iri);
  }

  /** The end of an address, which is the part an author can tell one term from another by. */
  protected localName(iri: string): string {
    const cut = Math.max(iri.lastIndexOf('/'), iri.lastIndexOf('#'));
    return iri.slice(cut + 1) || iri;
  }

  protected optionId(index: number): string {
    return `${this.listId}-${index}`;
  }

  protected type(event: Event): void {
    const text = (event.target as HTMLInputElement).value;
    this.typedChange.emit(text);
    clearTimeout(this.pause);
    this.inFlight?.abort();
    this.close();
    if (!this.searchable(text)) return;
    this.pause = setTimeout(() => void this.find(text.trim()), PAUSE);
  }

  /** What stands in the box now. The input behind it is a render later. */
  private text(): string {
    return (this.box()?.nativeElement.value ?? this.typed()).trim();
  }

  private searchable(text: string): boolean {
    const query = text.trim();
    return this.named() && !!this.endpoint() && query.length > 1 && !validIri(query);
  }

  private async find(query: string): Promise<void> {
    const ref = this.source();
    const release = this.release();
    const controller = new AbortController();
    this.inFlight?.abort();
    this.inFlight = controller;
    try {
      const answer = await this.client.search(
        {
          query,
          types: ['class'],
          sources: [{ ...selectorOf(ref), ...(release ? { version: { id: release } } : {}) }],
          pageSize: SUGGESTIONS,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const key = sourceKey(ref);
      const hits = answer.results.class?.collection.filter(
        (hit): hit is ClassHit => isClassHit(hit) && sourceKey(hit) === key && validIri(hit.termIri),
      );
      this.found.set(hits ?? []);
      this.foundFor.set(query);
      // Nothing is highlighted under the exact name of a term already excluded. Enter would otherwise
      // take the next one down.
      const same = this.same(query);
      this.active.set(same !== undefined && this.exclusions().includes(same.termIri) ? -1 : 0);
      this.listing.set(this.focused());
    } catch {
      // A term can still be excluded by its address.
    } finally {
      if (this.inFlight === controller) this.inFlight = undefined;
    }
  }

  private focused(): boolean {
    const box = this.box()?.nativeElement;
    const root = box?.getRootNode();
    return !!box && (root instanceof ShadowRoot || root instanceof Document) && root.activeElement === box;
  }

  /** Reopens the list of what is typed, for an author who comes back to the box. */
  protected reopen(): void {
    const query = this.text();
    if (!this.searchable(query)) return;
    if (this.foundFor() === query) this.listing.set(true);
    else void this.find(query);
  }

  protected press(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      // A name still being looked up is not wrong yet. Its terms open under the box.
      const text = this.text();
      if (this.searchable(text) && this.foundFor() !== text) {
        clearTimeout(this.pause);
        void this.find(text).then(() => {
          if (!this.open()) this.add();
        });
        return;
      }
      this.add();
      return;
    }
    if (event.key === 'Escape' && this.open()) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!this.open()) {
      if (event.key === 'ArrowDown') this.reopen();
      return;
    }
    event.preventDefault();
    const count = this.offered().length;
    this.active.update((at) => (event.key === 'ArrowDown' ? (at + 1) % count : (Math.max(at, 0) + count - 1) % count));
    afterNextRender(
      () => this.popup()?.nativeElement.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  /** Excludes the term the box stands on: the highlighted one, or the only one of the name typed. */
  protected add(): void {
    const hit = this.identified();
    if (hit !== undefined && !this.exclusions().includes(hit.termIri)) this.choose(hit);
    else this.added.emit(hit?.termIri ?? this.text());
  }

  /** The term the box identifies, or undefined. The list has to have been read for the text still in it. */
  identified(): ClassHit | undefined {
    const text = this.text();
    if (text === '' || this.foundFor() !== text) return undefined;
    return (this.open() ? this.offered()[this.active()] : undefined) ?? this.same(text);
  }

  /** The one term found that has exactly the name typed, already excluded or not. */
  private same(text: string): ClassHit | undefined {
    const same = this.found().filter((hit) => hit.termLabel.toLowerCase() === text.toLowerCase());
    return same.length === 1 ? same[0] : undefined;
  }

  protected choose(hit: ClassHit): void {
    this.name(hit.termIri, hit.termLabel);
    this.close();
    this.found.set([]);
    this.foundFor.set(null);
    this.added.emit(hit.termIri);
    this.box()?.nativeElement.focus();
  }

  protected close(): void {
    clearTimeout(this.pause);
    this.listing.set(false);
    for (const root of this.roots) root.removeEventListener('scroll', this.place, true);
    this.roots = [];
    window.removeEventListener('resize', this.place);
  }

  /** Shows the list in the top layer, where the table's own scrolling cannot cut it. */
  private show(): void {
    const popup = this.popup()?.nativeElement;
    if (!popup || !this.open()) return;
    if (typeof popup.showPopover === 'function' && !popup.matches(':popover-open')) popup.showPopover();
    this.place();
    if (this.roots.length) return;
    this.roots = scrollRootsAround(popup);
    for (const root of this.roots) root.addEventListener('scroll', this.place, { capture: true, passive: true });
    window.addEventListener('resize', this.place);
  }

  /** Hangs the list from its box, or stands it on the box where there is more room above. */
  private readonly place = (): void => {
    const popup = this.popup()?.nativeElement;
    const box = this.box()?.nativeElement;
    if (!popup || !box) return;
    const at = box.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(popup).getPropertyValue('--cedar-space-1')) || 4;
    const below = window.innerHeight - at.bottom - 2 * gap;
    const above = at.top - 2 * gap;
    const over = below < LEAST_ROOM && above > below;
    popup.style.left = `${at.left}px`;
    popup.style.width = `${at.width}px`;
    popup.style.top = over ? 'auto' : `${at.bottom + gap}px`;
    popup.style.bottom = over ? `${window.innerHeight - at.top + gap}px` : 'auto';
    popup.style.maxHeight = `${Math.max(0, over ? above : below)}px`;
  };
}
