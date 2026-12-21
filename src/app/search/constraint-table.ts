import { ConstraintMetadata } from './constraint-metadata';
import type { VersionInfo } from './search-types';
import { sourceSystemLabel } from './source-key';
import { Icon } from '../icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Localizer } from '../i18n/localization';
import {
  BRANCH_OPERATORS,
  DEFAULT_BRANCH_OPERATOR,
  isBranchOperator,
  type BranchOperator,
  type ControlledTermConfig,
  type ControlledTermSet,
} from './constraint-set';
import type { ClassHit } from './search-types';
import { constraintKind, constraintLabel, constraintUri, constraintAcronym } from './constraint-presentation';
import { validIri } from './constraint-validation';

/** What each branch operator is called where an author chooses one. */
const OPERATOR_LABELS: Readonly<Record<BranchOperator, string>> = {
  'is-a': 'table.branchScope.isA',
  'descendant-of': 'table.branchScope.descendantOf',
  'descendant-leaf': 'table.branchScope.descendantLeaf',
};

/** What a collapsed row says of a branch that does not select its root and every descendant. */
const OPERATOR_BADGES: Readonly<Record<BranchOperator, string | null>> = {
  'is-a': null,
  'descendant-of': 'table.branchScopeBadge.descendantOf',
  'descendant-leaf': 'table.branchScopeBadge.descendantLeaf',
};

/** Whatever a keyboard can reach, in the order it reaches it. */
const CONTROLS = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary, [tabindex="0"]';

/** One labelled fact an expanded row states from what its constraint stores. */
export interface ConstraintRowDetail {
  readonly label: string;
  readonly value: string;
  /** `literal` is an IRI or release identifier, `latest` the word for an unpinned release. */
  readonly kind: 'text' | 'literal' | 'latest';
}

/** Displays a draft and emits editing intents; the picker owns application and cancellation, and their buttons. */
@Component({
  imports: [Icon, TranslatePipe, ConstraintMetadata],
  selector: 'cetp-constraint-table',
  templateUrl: './constraint-table.html',
  styleUrl: './constraint-table.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.constraint-table-embedded]': 'embedded()' },
})
export class ConstraintTableComponent {
  protected readonly localizer = inject(Localizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  readonly set = input.required<ControlledTermSet>();
  readonly endpoint = input<string | null | undefined>();
  readonly versions = input<readonly (VersionInfo | undefined)[]>([]);
  readonly readOnly = input(false);
  /** The rows whose depth the picker refuses, so the depth field can say it is invalid. */
  readonly invalidDepths = input<ReadonlySet<number>>(new Set());
  /** The row the picker's message about the draft is about, and the message's id, to describe it. */
  readonly errorRow = input<number | null>(null);
  readonly errorId = input<string | null>(null);
  /** The term IRIs the picker has seen marked obsolete, so the table can warn about a set naming one. */
  readonly obsoleteTerms = input<ReadonlySet<string>>(new Set());
  /** Whether ontology rows offer and show per-ontology exclusions. */
  readonly ontologyExclusions = input(true);
  /** Whether the table offers and states the inactive-term policy, and warns about obsolete terms. */
  readonly inactivePolicy = input(true);
  /**
   * Whether a component other than the picker hosts the table. The host supplies the heading and the
   * frame, and the table reads CEDAR's design properties in place of the picker's private ones.
   */
  readonly embedded = input(false);
  /**
   * The facts each expanded row states, by row. A table given them shows only those facts and
   * requests no metadata. A table given none resolves each row's metadata from the terminology server.
   */
  readonly storedDetails = input<readonly (readonly ConstraintRowDetail[])[] | null>(null);
  /** The accessible name of each row's remove control, by row, where the host states one. */
  readonly removeLabels = input<readonly string[]>([]);
  readonly removed = output<number>();
  readonly actionRemoved = output<number>();
  readonly depthChanged = output<{ index: number; depth: number }>();
  readonly exclusionsChanged = output<{ index: number; exclusions: string[] }>();
  readonly operatorChanged = output<{ index: number; operator: BranchOperator }>();
  readonly includeInactiveChanged = output<boolean>();
  protected readonly exclusionErrorKey = signal<ReadonlyMap<number, string>>(new Map());
  protected readonly sourceSystemLabel = sourceSystemLabel;
  protected readonly constraintKind = constraintKind;
  protected readonly constraintLabel = constraintLabel;
  protected readonly constraintUri = constraintUri;
  protected readonly constraintAcronym = constraintAcronym;

  protected constraintSourceName(c: ControlledTermConfig): string {
    // sourceName is the label of the term or value set. ontologyName names the vocabulary.
    const name = typeof c.ontologyName === 'string' ? c.ontologyName.trim() : '';
    const acronym = constraintAcronym(c);
    if (name && name !== acronym) return name;
    if ('source' in c && typeof c.source === 'string') {
      const source = c.source.trim();
      if (source && source !== acronym && !source.includes('://')) return source;
    }
    return name || acronym;
  }

  /**
   * What keeps each row's own state with it, such as a branch's open details, when a row above it
   * is removed or moved, or its depth is edited.
   *
   * Tracked by position, removing a row opened the details of the one that took its place. Tracked
   * by what a row names, two rows naming one branch at two depths, or one property of two kinds,
   * shared a key. So each row has an id of its own, held by its constraint. Editing a depth puts a
   * new constraint in the row's place, and a constraint that takes the place of a departed row
   * naming the same thing takes over that row's id, so the row and its state stay. A host that
   * sets the whole set again keeps its rows the same way.
   *
   * The key is read from the constraint alone, because Angular keys the rows it already shows by
   * their old positions, and a key looked up by position in the new list gave an old row the key of
   * a new one.
   */
  protected rowKey(c: ControlledTermConfig): number {
    this.keyedRows();
    return this.rowIds.get(c) ?? -1;
  }

  // Use the same stable identity as @for, so expanding a row survives depth edits and reordering.
  protected readonly expandedRows = signal<ReadonlySet<number>>(new Set());

  protected collapse(event: Event, key: number, toggle: HTMLButtonElement): void {
    if (!this.expandedRows().has(key) || (event as KeyboardEvent).isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    this.toggleDetails(key);
    toggle.focus();
  }

  protected toggleDetails(key: number): void {
    const next = new Set(this.expandedRows());
    if (!next.delete(key)) next.add(key);
    this.expandedRows.set(next);
  }

  private readonly rowIds = new WeakMap<ControlledTermConfig, number>();
  // Multiple tables can share a shadow root. Each aria-controls must name just one detail row.
  private static nextRowId = 0;
  private shownRows: readonly ControlledTermConfig[] = [];

  /** Gives each constraint of the set its row's id, before any row's key is read. */
  private readonly keyedRows = computed(() => {
    const rows = this.set().constraints;
    const currentSet = new Set(rows);
    const departedByName = new Map<string, Array<{ row: ControlledTermConfig; index: number }>>();
    for (const [oldIndex, gone] of this.shownRows.entries()) {
      if (currentSet.has(gone)) continue;
      const named = rowNames(gone);
      let bucket = departedByName.get(named);
      if (!bucket) {
        bucket = [];
        departedByName.set(named, bucket);
      }
      bucket.push({ row: gone, index: oldIndex });
    }

    for (const [index, row] of rows.entries()) {
      if (this.rowIds.has(row)) continue;
      let id: number | undefined;
      if (departedByName.size > 0) {
        const bucket = departedByName.get(rowNames(row));
        if (bucket && bucket.length > 0) {
          const matchPos = bucket.findIndex((entry) => entry.index === index);
          const continued = matchPos >= 0 ? bucket.splice(matchPos, 1)[0] : bucket.shift();
          if (continued !== undefined) id = this.rowIds.get(continued.row);
        }
      }
      this.rowIds.set(row, id ?? ConstraintTableComponent.nextRowId++);
    }
    this.shownRows = rows;
    return rows;
  });

  protected readonly branchOperators = BRANCH_OPERATORS;

  protected operatorOf(c: ControlledTermConfig): BranchOperator {
    return c.sourceType === 'ontology-branch' && isBranchOperator(c.operator) ? c.operator : DEFAULT_BRANCH_OPERATOR;
  }

  protected operatorLabel(operator: BranchOperator): string {
    return this.localizer.t(OPERATOR_LABELS[operator]);
  }

  /** The badge a collapsed branch row shows, or null for a branch that selects as `is-a` does. */
  protected operatorBadge(c: ControlledTermConfig): string | null {
    if (c.sourceType !== 'ontology-branch') return null;
    const key = OPERATOR_BADGES[this.operatorOf(c)];
    return key === null ? null : this.localizer.t(key);
  }

  protected changeOperator(index: number, event: Event): void {
    if (this.readOnly()) return;
    const value = (event.target as HTMLSelectElement).value;
    if (isBranchOperator(value)) this.operatorChanged.emit({ index, operator: value });
  }

  protected changeIncludeInactive(event: Event): void {
    if (this.readOnly()) return;
    this.includeInactiveChanged.emit((event.target as HTMLInputElement).checked);
  }

  protected includeInactive(): void {
    if (this.readOnly()) return;
    this.includeInactiveChanged.emit(true);
  }

  /** The term IRIs an expanded row's metadata reported obsolete. */
  private readonly resolvedObsolete = signal<ReadonlySet<string>>(new Set());

  protected noteResolved(hit: ClassHit): void {
    if (hit.obsolete !== true || this.resolvedObsolete().has(hit.termIri)) return;
    this.resolvedObsolete.set(new Set(this.resolvedObsolete()).add(hit.termIri));
  }

  /**
   * The labels of the terms the set names that are known to be obsolete, while the set does not
   * admit inactive terms. Empty otherwise, which is when no warning shows.
   */
  protected readonly obsoleteConstraints = computed<readonly string[]>(() => {
    const set = this.set();
    if (set.includeInactive === true) return [];
    const known = this.obsoleteTerms();
    const resolved = this.resolvedObsolete();
    return set.constraints
      .filter((c) => c.sourceType === 'ontology-term' && (known.has(c.sourceId) || resolved.has(c.sourceId)))
      .map((c) => constraintLabel(c));
  });

  /** The warning about obsolete terms a set names, listing them as the author's language lists. */
  protected obsoleteWarning(labels: readonly string[]): string {
    const listed = new Intl.ListFormat(this.localizer.language(), { type: 'conjunction' }).format(labels);
    return this.localizer.plural('table.obsoleteWarning', labels.length, { labels: listed });
  }

  protected shortHash(id: string): string {
    return id.slice(0, 12);
  }
  protected changeDepth(index: number, event: Event): void {
    if (this.readOnly()) return;
    const value = (event.target as HTMLInputElement).value;
    const depth = value.trim() === '' ? Number.NaN : Number(value);
    this.depthChanged.emit({ index, depth });
  }

  protected exclusionsOf(c: ControlledTermConfig): readonly string[] {
    if (c.sourceType === 'ontology' && !this.ontologyExclusions()) return [];
    if ((c.sourceType === 'ontology' || c.sourceType === 'value-set') && Array.isArray(c.exclusions)) {
      return c.exclusions;
    }
    return [];
  }

  protected addExclusion(index: number, key: number, inputEl: HTMLInputElement): void {
    if (this.readOnly()) return;
    const raw = inputEl.value.trim();
    if (!validIri(raw)) {
      this.setExclusionError(key, 'table.exclusionInvalid');
      return;
    }
    const row = this.set().constraints[index];
    if (!row || (row.sourceType !== 'ontology' && row.sourceType !== 'value-set')) return;
    const current = this.exclusionsOf(row);
    if (current.includes(raw)) {
      this.setExclusionError(key, 'table.exclusionDuplicate');
      return;
    }
    this.setExclusionError(key, null);
    inputEl.value = '';
    this.exclusionsChanged.emit({ index, exclusions: [...current, raw] });
  }

  protected removeExclusion(index: number, key: number, iri: string): void {
    if (this.readOnly()) return;
    const row = this.set().constraints[index];
    if (!row || (row.sourceType !== 'ontology' && row.sourceType !== 'value-set')) return;
    this.setExclusionError(key, null);
    this.exclusionsChanged.emit({ index, exclusions: this.exclusionsOf(row).filter((entry) => entry !== iri) });
  }

  protected clearExclusionError(key: number): void {
    if (this.exclusionErrorKey().has(key)) this.setExclusionError(key, null);
  }

  private setExclusionError(key: number, errorKey: string | null): void {
    const next = new Map(this.exclusionErrorKey());
    if (errorKey === null) next.delete(key);
    else next.set(key, errorKey);
    this.exclusionErrorKey.set(next);
  }

  /**
   * Removes a constraint, and gives focus somewhere to go.
   *
   * The pressed button leaves with its row when the row is the last one, and focus then fell to the
   * page. It moves to the nearest control that remains: the remove button now in the row's place,
   * else the one above it, else the first control after the constraints.
   */
  protected removeConstraint(index: number): void {
    this.removed.emit(index);
    this.focusAfterRender(() => {
      const table = this.host.nativeElement.querySelector('table');
      return this.nearest('.constraint-row-actions button', index) ?? (table ? this.firstAfter(table) : null);
    });
  }

  /**
   * Removes a saved action, and gives focus somewhere to go, by the same rule. The last action takes
   * the list with it, and the control above the list is the last constraint's remove button.
   */
  protected removeAction(index: number): void {
    this.actionRemoved.emit(index);
    this.focusAfterRender(
      () =>
        this.nearest('.saved-actions button', index) ??
        this.nearest('.constraint-row-actions button', Infinity) ??
        this.firstAfter(this.host.nativeElement),
    );
  }

  private focusAfterRender(target: () => HTMLElement | null): void {
    afterNextRender(() => target()?.focus(), { injector: this.injector });
  }

  /** The control at a position in a list, or the last one when the list has grown shorter than that. */
  private nearest(selector: string, index: number): HTMLElement | null {
    const controls = this.host.nativeElement.querySelectorAll<HTMLElement>(selector);
    return controls[Math.min(index, controls.length - 1)] ?? null;
  }

  /** The first control a keyboard reaches after an element, anywhere in the picker. */
  private firstAfter(element: Element): HTMLElement | null {
    const root = element.getRootNode() as ParentNode;
    return (
      [...root.querySelectorAll<HTMLElement>(CONTROLS)].find(
        (control) =>
          !element.contains(control) &&
          element.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING &&
          control.getClientRects().length > 0,
      ) ?? null
    );
  }
}

/** What a row names, less the depth it edits in place. */
function rowNames(c: ControlledTermConfig): string {
  return JSON.stringify([
    c.sourceType,
    c.sourceSystem,
    constraintAcronym(c),
    constraintUri(c),
    c.version?.id,
    c.sourceType === 'ontology-term' ? c.termType : null,
    c.sourceType === 'ontology-property' ? c.propertyKind : null,
  ]);
}
