import { Icon } from '../icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Localizer, Message, languageTag, messageLanguage, messageOf, phrase } from '../i18n/localization';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { PROPERTY_CHILD_PAGE, TerminologyClient } from './terminology-client';
import { PropertyHit, PropertyHierarchy, PropertySummary, VersionInfo } from './search-types';
import { focusLost } from './focus-lost';
import { moveInTree } from './tree-keys';

@Component({
  imports: [Icon, TranslatePipe],
  selector: 'cetp-property-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section [attr.aria-label]="'property.details' | translate">
      @if (allowVersions() && versions().length) {
        <div class="release-toolbar">
          <span>{{ 'property.release' | translate: { release: releaseLabel() } }}</span>
          <!-- The name is the count shown, finished by hidden words, as on a result row's release count. -->
          <button
            type="button"
            class="release-toggle"
            [attr.aria-expanded]="showReleases()"
            (click)="showReleases.set(!showReleases())"
          >
            {{ localizer.t('stepper.of', { count: versions().length }) }}
            <span class="sr-only">{{ localizer.plural('property.releasesOf', versions().length) }}</span>
            <span aria-hidden="true"
              ><cetp-icon size="small" [name]="showReleases() ? 'chevron-up' : 'chevron-down'"
            /></span>
          </button>
        </div>
        @if (showReleases()) {
          <div
            class="releases"
            role="group"
            [attr.aria-label]="'property.releases' | translate"
            (keydown.escape)="closeReleases($event)"
          >
            @for (version of versions(); track $index + ':' + (version.id ?? '')) {
              <button
                type="button"
                class="release"
                [class.active]="version.id === current().versionId"
                [attr.aria-current]="version.id === current().versionId ? 'true' : null"
                (click)="changeVersion(version.id!)"
              >
                <span>{{ version.declaredVersion || version.effectiveDate || version.id }}</span>
                <code>{{ version.id }}</code>
              </button>
            }
          </div>
        }
      }
      @if (loading()) {
        <p role="status">{{ 'property.reading' | translate }}</p>
      }
      @if (error(); as message) {
        <!-- A sentence the terminology server wrote is in English. -->
        <p role="alert" [attr.lang]="messageLanguage(message)">{{ localizer.say(message) }}</p>
      }
      @if (hierarchy(); as tree) {
        <!--
          A tree of one Tab stop, as the class hierarchy is. The parents, the property under them and
          its children stand at three depths, drawn as indents. Each entry states its level and its
          place among its siblings, so the depth can be heard too. A set whose end has not been read
          has a size of -1, which means unknown.
        -->
        @let parents = tree.selected.property.parents.length;
        <div class="hierarchy-choice">
          <ol class="tree" role="tree" [attr.aria-label]="'property.hierarchy' | translate">
            @for (iri of tree.selected.property.parents; track $index + ':' + iri; let i = $index) {
              <li class="node" role="none" [style.--_cetp-tree-depth]="0">
                <span class="twist" aria-hidden="true"><cetp-icon size="small" name="chevron-down" /></span>
                @if (ancestor(iri); as parent) {
                  <button
                    type="button"
                    class="term"
                    role="treeitem"
                    [attr.tabindex]="stop() === 'parent' + i ? 0 : -1"
                    aria-level="1"
                    aria-expanded="true"
                    aria-selected="false"
                    [attr.aria-posinset]="i + 1"
                    [attr.aria-setsize]="parents"
                    [title]="iri"
                    (focus)="stop.set('parent' + i)"
                    (keydown)="treeKey($event)"
                    (click)="navigate(parent)"
                  >
                    {{ parent.label }}
                  </button>
                } @else {
                  <span
                    role="treeitem"
                    [attr.tabindex]="stop() === 'parent' + i ? 0 : -1"
                    aria-level="1"
                    aria-disabled="true"
                    aria-selected="false"
                    aria-expanded="true"
                    [attr.aria-posinset]="i + 1"
                    [attr.aria-setsize]="parents"
                    (focus)="stop.set('parent' + i)"
                    (keydown)="treeKey($event)"
                    >{{ 'property.notHeld' | translate: { iri } }}</span
                  >
                }
              </li>
            }
            <li class="node self" role="none" [style.--_cetp-tree-depth]="parents ? 1 : 0">
              <span class="twist" aria-hidden="true">
                @if (tree.children.length) {
                  <cetp-icon size="small" name="chevron-down" />
                }
              </span>
              <!-- The tree's Tab stop, and where focus goes when the entry that led here has gone. Pressing it does nothing. -->
              <button
                type="button"
                class="term"
                role="treeitem"
                [attr.tabindex]="stop() === 'self' ? 0 : -1"
                [attr.aria-level]="parents ? 2 : 1"
                aria-posinset="1"
                aria-setsize="1"
                [attr.aria-expanded]="tree.children.length ? true : null"
                aria-selected="true"
                [title]="tree.selected.property.iri"
                (focus)="stop.set('self')"
                (keydown)="treeKey($event)"
              >
                {{ tree.selected.property.label }}
              </button>
            </li>
            @for (child of tree.children; track $index + ':' + child.iri; let i = $index) {
              <li class="node" role="none" [style.--_cetp-tree-depth]="parents ? 2 : 1">
                <span class="twist" aria-hidden="true">
                  @if (child.hasChildren) {
                    <cetp-icon size="small" name="chevron-right" />
                  }
                </span>
                <button
                  type="button"
                  class="term"
                  role="treeitem"
                  [attr.tabindex]="stop() === 'child' + i ? 0 : -1"
                  [attr.aria-level]="parents ? 3 : 2"
                  [attr.aria-posinset]="i + 1"
                  [attr.aria-setsize]="more() ? -1 : tree.children.length"
                  [attr.aria-expanded]="child.hasChildren ? false : null"
                  aria-selected="false"
                  [title]="child.iri"
                  (focus)="stop.set('child' + i)"
                  (keydown)="treeKey($event)"
                  (click)="navigate(child)"
                >
                  {{ child.label }}
                </button>
              </li>
            }
            @if (more()) {
              <li class="more" role="none">
                <button
                  type="button"
                  class="term"
                  role="treeitem"
                  [attr.tabindex]="stop() === 'more' ? 0 : -1"
                  [attr.aria-level]="parents ? 3 : 2"
                  aria-selected="false"
                  [disabled]="loading()"
                  (focus)="stop.set('more')"
                  (keydown)="treeKey($event)"
                  (click)="loadMore()"
                >
                  {{ 'property.moreChildren' | translate }}
                </button>
              </li>
            }
          </ol>
          <button
            type="button"
            class="use"
            [disabled]="stale() || loading() || !!error()"
            (click)="chosen.emit(current())"
          >
            {{ 'common.select' | translate }}
          </button>
        </div>
        @for (literal of tree.selected.property.literals; track $index) {
          @if (isDescription(literal.predicate)) {
            <p class="description">
              <span dir="auto" [attr.lang]="languageTag(literal.lang)">{{ literal.value }}</span>
              @if (literal.lang) {
                ({{ literal.lang }})
              }
            </p>
          }
        }
      }
    </section>
  `,
  styleUrl: './property-detail.scss',
})
export class PropertyDetailComponent {
  private readonly client = inject(TerminologyClient);
  protected readonly localizer = inject(Localizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly languageTag = languageTag;
  protected readonly messageLanguage = messageLanguage;
  readonly hit = input.required<PropertyHit>();
  readonly allowVersions = input(true);
  readonly stale = input(false);
  readonly focused = output<PropertyHit | null>();
  readonly chosen = output<PropertyHit>();
  /** The releases the panel read, so the picker can record a chosen release's labels with its hash. */
  readonly releases = output<readonly VersionInfo[]>();
  protected readonly current = signal<PropertyHit>(null!);
  protected readonly hierarchy = signal<PropertyHierarchy | null>(null);
  protected readonly versions = signal<readonly VersionInfo[]>([]);
  protected readonly loading = signal(false);
  protected readonly error = signal<Message | null>(null);
  protected readonly more = signal(false);
  protected readonly showReleases = signal(false);
  protected releaseLabel(): string {
    const version = this.versions().find((v) => v.id === this.current()?.versionId);
    return version?.declaredVersion || version?.effectiveDate || this.current()?.versionId || '';
  }
  private attempt?: AbortController;
  /** The entry of the tree that Tab stops at. It starts at the property itself. */
  protected readonly stop = signal('self');

  /** Right on a child opens it, which makes the detail about it. The parents and the property stay open. */
  protected treeKey(event: KeyboardEvent): void {
    moveInTree(event, () => (event.target as HTMLElement).click(), false);
  }

  constructor() {
    effect((onCleanup) => {
      const hit = this.hit();
      const controller = new AbortController();
      this.versions.set([{ id: hit.versionId }]);
      if (this.allowVersions())
        void this.client
          .propertyVersions(hit.sourceAcronym, controller.signal)
          .then((versions) => {
            if (controller.signal.aborted) return;
            this.versions.set(versions.filter((v) => v.propertiesAvailable));
            this.releases.emit(this.versions());
          })
          .catch(() => {
            /* Current release remains usable if the release list is unavailable. */
          });
      void this.read(hit);
      onCleanup(() => {
        controller.abort();
        this.attempt?.abort();
      });
    });
  }

  protected ancestor(iri: string) {
    return this.hierarchy()?.ancestors.find((parent) => parent.iri === iri);
  }
  protected isDescription(predicate: string): boolean {
    return predicate.endsWith('#comment') || predicate.endsWith('#definition') || predicate.endsWith('/IAO_0000115');
  }
  /**
   * Makes the detail about a parent or a child. The tree is replaced while that property is read,
   * and the pressed button goes with it, so focus fell to the page. Unless the author has moved it
   * since, it goes to the property the detail is now about.
   */
  protected async navigate(property: Pick<PropertySummary, 'iri' | 'label' | 'kind' | 'obsolete'>): Promise<void> {
    this.showReleases.set(false);
    const completed = await this.read({
      ...this.current(),
      termIri: property.iri,
      termLabel: property.label,
      propertyKind: property.kind,
      obsolete: property.obsolete,
    });
    // Not for a detail that closed, nor for one another click has since moved on.
    if (!completed || this.current().termIri !== property.iri) return;
    afterNextRender(
      () => {
        if (!focusLost(this.host.nativeElement)) return;
        this.host.nativeElement.querySelector<HTMLElement>('.node.self > .term')?.focus();
      },
      { injector: this.injector },
    );
  }
  protected closeReleases(event: Event): void {
    const key = event as KeyboardEvent;
    if (key.isComposing) return;
    key.preventDefault();
    key.stopPropagation();
    this.showReleases.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.release-toggle')?.focus();
  }
  /**
   * Reads the chosen release. The list closes and takes the pressed button with it, so focus moves
   * to the toggle that opened the list, the nearest control that remains.
   */
  protected changeVersion(versionId: string): void {
    this.showReleases.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.release-toggle')?.focus();
    void this.read({ ...this.current(), versionId });
  }

  /**
   * Reads the next children. The button is disabled while they are read and gone once there are no
   * more, and either way focus left it. Unless the author has moved it since, it returns to the
   * button while one remains, and otherwise goes to the first child that arrived, which is where
   * the reading continues.
   */
  protected async loadMore(): Promise<void> {
    const shown = this.hierarchy()?.children.length ?? 0;
    const completed = await this.read(this.current(), shown);
    // A detail that closed or moved on while the page was read has nothing left to put focus in.
    if (!completed) return;
    afterNextRender(
      () => {
        const detail = this.host.nativeElement;
        if (!focusLost(detail)) return;
        const more = detail.querySelector<HTMLElement>('.more button');
        const arrived = detail.querySelectorAll<HTMLElement>('.node.self ~ .node button.term')[shown];
        (more ?? arrived)?.focus();
      },
      { injector: this.injector },
    );
  }
  private async read(hit: PropertyHit, offset = 0): Promise<boolean> {
    this.attempt?.abort();
    const attempt = new AbortController();
    this.attempt = attempt;
    this.current.set(hit);
    this.loading.set(true);
    this.error.set(null);
    if (!offset) {
      this.stop.set('self');
      this.focused.emit(null);
      this.hierarchy.set(null);
    }
    try {
      const result = await this.client.propertyHierarchy(hit, attempt.signal, offset);
      if (attempt.signal.aborted) return false;
      const selected = {
        ...hit,
        termLabel: result.selected.property.label,
        obsolete: result.selected.property.obsolete,
      };
      this.current.set(selected);
      const existing = offset ? (this.hierarchy()?.children ?? []) : [];
      const seen = new Set(existing.map((child) => child.iri));
      const added = result.children.filter((child) => {
        if (seen.has(child.iri)) return false;
        seen.add(child.iri);
        return true;
      });
      this.hierarchy.set({
        ...result,
        children: [...existing, ...added],
      });
      this.more.set(added.length > 0 && result.children.length >= PROPERTY_CHILD_PAGE);
      this.focused.emit(selected);
      return true;
    } catch (error) {
      if (!attempt.signal.aborted) this.error.set(messageOf(error, phrase('errors.propertyUnreadable')));
      return false;
    } finally {
      if (!attempt.signal.aborted) this.loading.set(false);
    }
  }
}
