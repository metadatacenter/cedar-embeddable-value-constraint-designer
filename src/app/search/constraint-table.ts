import { ConstraintMetadata } from './constraint-metadata';
import type { VersionInfo } from './search-types';
import { sourceSystemLabel, isUnversioned } from './source-key';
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
  linkedSignal,
  output,
  signal,
  viewChildren,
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
import {
  constraintKind,
  constraintLabel,
  constraintUri,
  constraintAcronym,
  answerRegistry,
  definedByTheList,
  scopedTermKey,
} from './constraint-presentation';
import { TermExclusions } from './term-exclusions';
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
  imports: [Icon, TranslatePipe, ConstraintMetadata, TermExclusions],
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
  /** What the rows are, for the words that name them. */
  readonly about = input<'constraints' | 'properties' | 'types'>('constraints');
  /** Whether the table can hold one row only, which its heading counts. */
  readonly single = input(false);
  protected readonly heading = computed(() => {
    const about = this.about();
    return about === 'constraints'
      ? this.localizer.t('table.heading')
      : this.localizer.t(`subject.${about}.heading.${this.single() ? 'one' : 'many'}`);
  });

  /** The key of a word that names a row, in the words of what the rows are. */
  private word(key: 'term' | 'empty' | 'removeConstraint' | 'removeConstraintTitle'): string {
    const about = this.about();
    return about === 'constraints' ? `table.${key}` : `subject.${about}.${key}`;
  }

  protected readonly termHeading = computed(() => this.localizer.t(this.word('term')));
  protected readonly emptyMessage = computed(() =>
    this.localizer.t(this.readOnly() ? 'table.emptyReadOnly' : this.word('empty')),
  );
  protected readonly removeTitle = computed(() => this.localizer.t(this.word('removeConstraintTitle')));

  protected removeAriaLabel(index: number): string {
    return this.removeLabels()[index] ?? this.localizer.t(this.word('removeConstraint'), { number: index + 1 });
  }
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
  protected readonly isUnversioned = isUnversioned;
  protected readonly constraintKind = constraintKind;
  protected readonly constraintLabel = constraintLabel;
  protected readonly constraintUri = constraintUri;
  protected readonly constraintAcronym = constraintAcronym;
  protected readonly definedByTheList = definedByTheList;

  /** The source of an answer its own list defines. */
  protected listSource(c: ControlledTermConfig): string {
    return answerRegistry(constraintUri(c)) ?? this.localizer.t('common.definedInList');
  }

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
   * shared a key. So each row gets an id of its own via a pure `linkedSignal`: editing a depth puts
   * a new constraint in the row's place, and a constraint that takes the place of a departed row
   * naming the same thing takes over that row's id, so the row and its state stay. Duplicate object
   * references in the same array each consume a distinct key so Angular never sees a collision.
   */
  private readonly rowState = linkedSignal<
    readonly ControlledTermConfig[],
    {
      readonly entries: readonly { readonly row: ControlledTermConfig; readonly key: number }[];
      readonly byRef: ReadonlyMap<ControlledTermConfig, number>;
      readonly nextId: number;
    }
  >({
    source: () => this.set().constraints,
    computation: (rows, previous) => {
      const prevEntries = previous?.value.entries ?? [];
      let nextId = previous?.value.nextId ?? 0;

      const remainingCounts = new Map<ControlledTermConfig, number>();
      for (const row of rows) {
        remainingCounts.set(row, (remainingCounts.get(row) ?? 0) + 1);
      }

      const keptByRef = new Map<ControlledTermConfig, Array<{ key: number; index: number }>>();
      const departedByName = new Map<string, Array<{ key: number; index: number }>>();
      for (const [oldIndex, entry] of prevEntries.entries()) {
        const stillNeeded = remainingCounts.get(entry.row) ?? 0;
        if (stillNeeded > 0) {
          remainingCounts.set(entry.row, stillNeeded - 1);
          let queue = keptByRef.get(entry.row);
          if (!queue) {
            queue = [];
            keptByRef.set(entry.row, queue);
          }
          queue.push({ key: entry.key, index: oldIndex });
        } else {
          const named = rowNames(entry.row);
          let bucket = departedByName.get(named);
          if (!bucket) {
            bucket = [];
            departedByName.set(named, bucket);
          }
          bucket.push({ key: entry.key, index: oldIndex });
        }
      }

      const byRef = new Map<ControlledTermConfig, number>();
      const entries = rows.map((row, index) => {
        let key: number;
        const kept = keptByRef.get(row);
        if (kept && kept.length > 0) {
          const samePos = kept.findIndex((item) => item.index === index);
          key = (samePos >= 0 ? kept.splice(samePos, 1)[0]! : kept.shift()!).key;
        } else {
          const bucket = departedByName.get(rowNames(row));
          if (bucket && bucket.length > 0) {
            const samePos = bucket.findIndex((item) => item.index === index);
            key = (samePos >= 0 ? bucket.splice(samePos, 1)[0]! : bucket.shift()!).key;
          } else {
            key = nextId++;
          }
        }
        if (!byRef.has(row)) byRef.set(row, key);
        return { row, key };
      });

      return { entries, byRef, nextId };
    },
  });

  protected readonly keyedRows = computed(() => this.rowState().entries);

  protected rowKey(c: ControlledTermConfig): number {
    return this.rowState().byRef.get(c) ?? -1;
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

  // Multiple tables can share a shadow root. Each aria-controls must name just one detail row.
  private static nextTableId = 0;
  protected readonly tableId = ConstraintTableComponent.nextTableId++;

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

  /** How deep a branch goes, as its collapsed row says it, or null for a branch that takes every level. */
  protected depthBadge(c: ControlledTermConfig): string | null {
    const depth = c.sourceType === 'ontology-branch' ? c.searchDepth : undefined;
    if (depth === undefined || !Number.isSafeInteger(depth) || depth < 1) return null;
    return this.localizer.plural('table.branchDepthBadge', depth);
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

  /** The `(source, release, termIri)` keys an expanded row's metadata reported obsolete on the current endpoint. */
  private readonly resolvedObsolete = linkedSignal<string | null, ReadonlySet<string>>({
    source: () => this.endpoint() ?? null,
    computation: () => new Set(),
  });

  /**
   * Whether a row that names no term has to ask which release its source is at. A row whose release
   * the last answer named, or that pins one with its date, has it already.
   */
  protected releaseWanted(c: ControlledTermConfig, index: number): boolean {
    return (
      (c.sourceType === 'ontology' || c.sourceType === 'value-set') &&
      !isUnversioned(c.sourceSystem) &&
      !(this.versions()[index]?.effectiveDate ?? c.version?.effectiveDate)
    );
  }

  protected noteResolved(c: ControlledTermConfig, index: number, hit: ClassHit): void {
    if (hit.obsolete !== true) return;
    const acronym = constraintAcronym(c);
    const pinned = c.version?.id;
    const keys = [scopedTermKey(c.sourceSystem, acronym, pinned, hit.termIri)];
    const observed = pinned ? undefined : this.versions()[index]?.id;
    if (observed) keys.push(scopedTermKey(c.sourceSystem, acronym, observed, hit.termIri));
    const current = this.resolvedObsolete();
    if (keys.every((key) => current.has(key))) return;
    const next = new Set(current);
    for (const key of keys) next.add(key);
    this.resolvedObsolete.set(next);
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
    const versions = this.versions();
    return set.constraints
      .filter((c, i) => {
        if (c.sourceType !== 'ontology-term') return false;
        const acronym = constraintAcronym(c);
        const pinned = c.version?.id;
        if (pinned) {
          const key = scopedTermKey(c.sourceSystem, acronym, pinned, c.sourceId);
          return known.has(key) || resolved.has(key);
        }
        const latestKey = scopedTermKey(c.sourceSystem, acronym, undefined, c.sourceId);
        if (known.has(latestKey) || resolved.has(latestKey)) return true;
        const observed = versions[i]?.id;
        if (!observed) return false;
        const observedKey = scopedTermKey(c.sourceSystem, acronym, observed, c.sourceId);
        return known.has(observedKey) || resolved.has(observedKey);
      })
      .map((c) => constraintLabel(c));
  });

  private readonly listFormatter = computed(
    () => new Intl.ListFormat(this.localizer.language(), { type: 'conjunction' }),
  );

  /** The warning about obsolete terms a set names, listing them as the author's language lists. */
  protected obsoleteWarning(labels: readonly string[]): string {
    const listed = this.listFormatter().format(labels);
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

  /** The address typed in each row's exclusion box and not yet added, by row. It outlives the row's details closing. */
  private readonly typedExclusions = signal<ReadonlyMap<number, string>>(new Map());

  protected typedExclusion(key: number): string {
    return this.typedExclusions().get(key) ?? '';
  }

  protected typeExclusion(key: number, typed: string): void {
    this.setTypedExclusion(key, typed);
    this.clearExclusionError(key);
  }

  private setTypedExclusion(key: number, value: string): void {
    this.typedExclusions.update((typed) => {
      const next = new Map(typed);
      if (value === '') next.delete(key);
      else next.set(key, value);
      return next;
    });
  }

  private readonly exclusionBoxes = viewChildren(TermExclusions);

  /** The address of the one term a row's box names, where its list has already found it. */
  private typedAddress(key: number): string | undefined {
    const typed = this.typedExclusion(key);
    return this.exclusionBoxes()
      .find((box) => box.key() === key && box.typed() === typed)
      ?.identified()?.termIri;
  }

  /** Whether a row holds an address that was typed and not added, which leaving would lose. */
  readonly hasTypedExclusions = computed(() =>
    this.keyedRows().some((entry) => this.typedExclusion(entry.key).trim() !== ''),
  );

  /**
   * Adds every address still in a box, as its Add button would, and says whether all of them went on.
   *
   * One that cannot be added opens its row on the reason. One the row already excludes asks for
   * nothing, so it is let go.
   */
  addTypedExclusions(): boolean {
    let refused: number | null = null;
    for (const [index, { row, key }] of this.keyedRows().entries()) {
      const typed = this.typedExclusion(key).trim();
      if (typed === '') continue;
      const address = this.typedAddress(key) ?? typed;
      if (this.exclusionsOf(row).includes(address)) this.setTypedExclusion(key, '');
      else if (!this.addExclusion(index, key, address)) refused ??= key;
    }
    if (refused === null) return true;
    const key = refused;
    if (!this.expandedRows().has(key)) this.toggleDetails(key);
    this.focusAfterRender(() =>
      this.host.nativeElement.querySelector<HTMLInputElement>(
        `#constraint-details-${this.tableId}-${key} .exclusion-add input`,
      ),
    );
    return false;
  }

  /** Excludes the term at an address from a row, saying whether it could. */
  protected addExclusion(index: number, key: number, raw: string): boolean {
    const row = this.set().constraints[index];
    if (this.readOnly() || !row || (row.sourceType !== 'ontology' && row.sourceType !== 'value-set')) return false;
    if (!validIri(raw)) {
      this.setExclusionError(
        key,
        row.sourceType === 'ontology' ? 'table.exclusionInvalid' : 'table.exclusionAddressInvalid',
      );
      return false;
    }
    const current = this.exclusionsOf(row);
    if (current.includes(raw)) {
      this.setExclusionError(key, 'table.exclusionDuplicate');
      return false;
    }
    this.setExclusionError(key, null);
    this.setTypedExclusion(key, '');
    this.exclusionsChanged.emit({ index, exclusions: [...current, raw] });
    return true;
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
