import { TextPolicy } from 'cedar-model-typescript-library/policy';
import { elideText, hasFewerGraphemes, searchKey, splitMatch } from './search/text-match';
import { Icon } from './icon';
import { NearEnd } from './near-end';
import { PickerCoordinator } from './search/picker-coordinator';
import { displayConstraints, validateConstraints, validIri } from './search/constraint-validation';
import { hierarchyRows, nodeToExtend } from './search/hierarchy-rows';
import { ConstraintTableComponent } from './search/constraint-table';
import { readClassRecord } from './search/constraint-metadata';
import { searchableConstraints } from './search/integrated-search';
import {
  constraintKind,
  constraintLabel,
  constraintUri,
  answerRegistry,
  constraintAcronym,
  constraintIdentity,
  scopedTermKey,
  definedByTheList,
  servedAcronym,
} from './search/constraint-presentation';
import { focusLost } from './search/focus-lost';
import { moveInTree } from './search/tree-keys';
import { scrollRootsAround } from './search/scroll-roots';
import {
  MAX_CACHED_TREES,
  NARROWING_PAGE,
  boundedSet,
  fetchOntologyPages,
  mergeSources,
  rankOntologyNameMatches,
} from './search/ontology-narrowing';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  DestroyRef,
  HostListener,
  Injector,
  ViewEncapsulation,
  afterNextRender,
  booleanAttribute,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
  untracked,
} from '@angular/core';
import type { CetpDiagnostic, CetpValidationReport } from './cevcd-public-api';
import {
  BranchOperator,
  ControlledTermSet,
  ControlledTermConfig,
  DEFAULT_BRANCH_OPERATOR,
  isBranchOperator,
} from './search/constraint-set';
import { toControlledTermConfig, valueSetName } from './search/picked-constraint';
import { plainCopy } from './search/plain-copy';
import { serverBase } from './search/server-base';
import {
  DEFAULT_SOURCE_SYSTEM,
  SourceRef,
  providerLabel,
  sourceSystemLabel,
  isUnversioned,
  sameSystem,
  selectorOf,
  sourceKey,
  systemOf,
} from './search/source-key';
import { PropertyDetailComponent } from './search/property-detail';
import { NgTemplateOutlet } from '@angular/common';
import { InterpolationParameters, TranslatePipe } from '@ngx-translate/core';
import {
  CetpLanguage,
  DEFAULT_LANGUAGE,
  Localizer,
  Message,
  Passage,
  countKey,
  languageOf,
  languageTag,
  messageLanguage,
  messageOf,
  passage,
  phrase,
  provideLocalization,
} from './i18n/localization';
import { FontRegistrar } from './font-registrar/font-registrar';
import { HierarchyOutcome, TerminologyClient } from './search/terminology-client';
import {
  PropertyHit,
  BranchHit,
  ClassHit,
  Hierarchy,
  Hit,
  MatchedLabel,
  OntologyHit,
  SearchKind,
  SearchQuery,
  SearchResponse,
  SearchSelection,
  SourceSelector,
  SourceBlock,
  TAB_ORDER,
  TermRef,
  TreeRow,
  TypeResults,
  SelectedConstraint,
  ValueSetHit,
  VersionInfo,
  isBranchHit,
  isClassHit,
  isOntologyHit,
  isValueSetHit,
} from './search/search-types';

/** The custom element tag the host page uses for the sibling term picker. */
export const CETP_TAG = 'cedar-embeddable-term-picker';

/** How long the author stops typing before a search runs. */
const DEBOUNCE_MS = 250;

/**
 * The shortest query the whole corpus is searched for, and how long one below it waits before the
 * rule is mentioned.
 *
 * Not a validation rule but a cost: a corpus-wide search ranks every name it matched, and the first
 * few characters match most of them. Measured 2026-08-26 against the served corpus, typing towards
 * "cellular" costs 4,200 ms at "ce" and 2,512 at "cel", then falls to 539 at "cellu" and stays
 * there. The expense is concentrated in exactly the characters an author passes through on the way
 * to what they meant, so the query is not sent until they have arrived.
 *
 * Narrowing to a source lifts it. A scoped search reads only that ontology and answers in tens of
 * milliseconds, so an author looking for a two-letter code narrows first and types it freely.
 *
 * The wait exists so the rule is explained to someone who stopped, not to someone still typing:
 * rest below the floor and it is said, type on and it is never mentioned.
 */
const MIN_CORPUS_QUERY = 3;
const SHORT_QUERY_MS = 900;

/**
 * The shortest query the narrowing panel ranks ontologies for. The ranking is a corpus-wide search,
 * which the server refuses below two characters, and asking it for one only fetched the refusal.
 */
const MIN_RANKING_QUERY = 2;

/** Labels per page for the folding tabs, rows per page for the rest. */
const PAGE_SIZE = 25;

/** How many of them the narrowing panel shows before its list scrolls. */
const NARROWING_ROWS = 10;

/** The least height the narrowing panel is kept to a dialog for: its finder, a few rows and its buttons. */
const NARROWING_ROOM = 280;

/** How many of a term's other names a panel shows before saying how many are left. */
const NAME_LIMIT = 8;

/**
 * One branch label, and every place the corpus offers it.
 *
 * Folded across ontologies as well as within one, so "melanoma" is a row rather than a hundred.
 * A position is an ontology plus a parent: a hundred ontologies each name melanoma, and RH-MESH
 * names it four times over at different points in its tree, so the count of positions and the count
 * of ontologies are not the same number and the row says both when they differ.
 */
export interface BranchGroup {
  readonly label: string;
  readonly ontologyCount: number;
  readonly hits: readonly [BranchHit, ...BranchHit[]];
}

/** What the picker chooses: one constraint, a table of them, or one term for a default value. */
type SelectionMode = 'constraint' | 'constraints' | 'term';
const SELECTION_MODES: readonly SelectionMode[] = ['constraint', 'constraints', 'term'];

/**
 * Whether two lists hold equal entries in the same order.
 *
 * A host outside Angular can assign a fresh copy of the same list on every render, as a React
 * effect or a Vue watcher does. Read by identity, each copy was a new question: the search in the
 * air was dropped and the same one sent again.
 */
function sameEntries<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** Whether two values hold equal content, for a value derived from an object a host can copy. */
function sameContent<T>(a: T, b: T): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** What the table holds, which decides the words around it. */
type PickerSubject = 'constraints' | 'properties' | 'types';
const SUBJECTS: readonly PickerSubject[] = ['constraints', 'properties', 'types'];

function subjectOf(value: unknown): PickerSubject | undefined {
  return SUBJECTS.find((subject) => subject === value);
}

/** A mode as the input reads it, with anything that is not one of the three read as the default. */
function selectionModeOf(value: unknown): SelectionMode {
  return SELECTION_MODES.find((mode) => mode === value) ?? 'constraints';
}

/** A release as a constraint records it: the hash, with the two labels where they are known. */
function labelled(id: string, known: VersionInfo | undefined): VersionInfo {
  return {
    id,
    ...(known?.effectiveDate ? { effectiveDate: known.effectiveDate } : {}),
    ...(known?.declaredVersion ? { declaredVersion: known.declaredVersion } : {}),
  };
}

/** Trims a search query under CEDAR blankness rules so control-only padding counts as empty. */
/** What a group holds where no release was chosen in it: one value, so that reading it changes nothing. */
const NO_PINS: ReadonlyMap<string, VersionInfo> = new Map();

const trimmedQuery = (value: string): string => (TextPolicy.isBlank(value) ? '' : value.trim());

/**
 * One label, and the ontologies that offer it.
 *
 * A query for a common term returns the same string from a hundred ontologies, so the flat list is
 * one word repeated. The author's question at that point is which ontology, and collapsing asks it
 * directly. The count is exact rather than a property of the page: the terms results are paged by
 * distinct label and carry every hit of the labels on the page, so a fold here sees the whole group.
 */
export interface LabelGroup {
  /** Stable key of the group's underlying term label, distinct from a coded term's matched title. */
  readonly key: string;
  /** What the row is titled: the term's label, or the name that matched when the label is a code. */
  readonly label: string;
  /** The label the ontology gave, when it is a code and the title came from a matched name. */
  readonly code?: string | undefined;
  /** The language of the title, when it came from a matched name that carries one. */
  readonly language?: string | null | undefined;
  readonly hits: readonly [ClassHit, ...ClassHit[]];
}

/** Stands in for a parameter while a phrase is split around it, and is never shown. */
const PARAMETER_MARK = '\u0000';

interface CandidateVM {
  readonly candidate: OntologyHit;
  readonly key: string;
  readonly name: string;
  readonly countText: string;
}

interface StepperVM {
  readonly version: string;
  readonly pinned: boolean;
  readonly versionTitle: string;
  readonly count: number | undefined;
  readonly ofText: string;
  readonly showAllReleasesTitle: string;
  readonly releasesOfText: string;
}

interface ChildVM {
  readonly hit: ClassHit | BranchHit;
  readonly key: string;
  /** The source as the row states it: its acronym, or where a term the field's list defines comes from. */
  readonly who: string;
  readonly sourceName: string;
  readonly authority: string;
  readonly apart: string;
  readonly byId: boolean;
  readonly parent: string;
  readonly replacedByText: string;
  readonly line: string;
  readonly descendantsText: string;
}

interface ChildGroupVM {
  readonly hasReleases: boolean;
  readonly rows: readonly ChildVM[];
}

interface OntologyVM {
  readonly hit: OntologyHit;
  readonly key: string;
  readonly sourceKey: string;
  readonly line: string;
  readonly nameParts: readonly [string, string, string];
  readonly acronymParts: readonly [string, string, string];
  readonly authority: string;
  readonly countText: string;
}

interface ValueSetVM {
  readonly hit: ValueSetHit;
  readonly key: string;
  readonly line: string;
  readonly shortName: string;
  readonly fullName: string;
  readonly authority: string;
  readonly matched: string;
  readonly valuesText: string;
}

/** The two constraints a term can become. */
type TermKind = 'class' | 'branch';
const ONLY_TERM: readonly TermKind[] = ['class'];
const ONLY_BRANCH: readonly TermKind[] = ['branch'];
const TERM_FIRST: readonly TermKind[] = ['class', 'branch'];
const BRANCH_FIRST: readonly TermKind[] = ['branch', 'class'];

@Component({
  // Distinct from CETP_TAG so CEVCD can compose this component inside its template without
  // triggering a second custom-element upgrade and duplicate ShadowRoot attachment.
  selector: 'cetp-term-picker',
  imports: [
    Icon,
    NearEnd,
    FontRegistrar,
    NgTemplateOutlet,
    PropertyDetailComponent,
    ConstraintTableComponent,
    TranslatePipe,
  ],
  providers: [TerminologyClient],
  viewProviders: [provideLocalization()],
  templateUrl: './cedar-embeddable-term-picker.html',
  styleUrl: './cedar-embeddable-term-picker.scss',
  encapsulation: ViewEncapsulation.ShadowDom,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Lets the table mode fill a host that gives it a fixed height; see the stylesheet.
  // Language is marked inside the shadow tree rather than on the host element, matching CEE/CED.
  // An attribute rather than a class, which a host assigning `className` would remove.
  host: {
    '[attr.cetp-table-mode]': 'tableMode() ? "" : null',
    '[attr.cetp-inline]': 'inline() ? "" : null',
    '[attr.cetp-pending]': 'hasUnappliedEdits() ? "" : null',
    '[attr.cetp-read-only]': 'readOnly() ? "" : null',
  },
})
export class CedarEmbeddableTermPicker {
  private readonly client = inject(TerminologyClient);
  /** The host can suppress selection reports independently of search. */
  readonly disableSelectionTelemetry = input(false, { transform: booleanAttribute });
  /** Never share a deduplication token between terminology endpoints. */
  private readonly telemetrySessionId = computed(() => {
    this.terminologyBaseUrl();
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `cetp-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
  });
  private readonly draftPositions = new Map<
    string,
    {
      query: string;
      sessionId: string;
      rank: number;
      size: number;
      restricted: boolean;
      authority: SearchSelection['authority'];
    }
  >();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  protected readonly sourceSystemLabel = sourceSystemLabel;
  protected readonly isUnversioned = isUnversioned;
  protected readonly localizer = inject(Localizer);

  /**
   * The query the picker opens on, so a host can seed it from the field's name.
   *
   * Removing the `query` attribute delivers `null`, and a host may set `undefined`. Both mean no
   * query, which is what the picker would otherwise have to guard for at every reading.
   */
  readonly query = input('', {
    transform: (value: string | null | undefined) => (value === null || value === undefined ? '' : String(value)),
  });

  /**
   * The language the picker speaks: `en` or `hu`.
   *
   * Settable as a property or as the `language` attribute, and at any time: the picker redraws in
   * the new language at once, including any message already on screen. A tag such as `hu-HU` is
   * read by its language. A value the picker does not speak falls back to English rather than
   * showing translation keys.
   */
  readonly language = input<CetpLanguage, unknown>(DEFAULT_LANGUAGE, { transform: languageOf });

  /**
   * A default is one term; constraint authoring also offers branches and vocabularies.
   *
   * A value other than the three modes, including a removed attribute, is the default: the picker
   * otherwise fell between modes, offering every kind and emitting single picks with no table.
   */
  readonly selectionMode = input<SelectionMode, unknown>('constraints', { transform: selectionModeOf });
  /**
   * What the table is a list of, for the words around it: `constraints`, `properties` or `types`.
   *
   * Left out, a picker offering properties alone speaks of properties and any other speaks of
   * constraints. A host choosing an artifact's types says so, since those are terms like any other.
   */
  readonly subject = input<PickerSubject | undefined, unknown>(undefined, { transform: subjectOf });
  protected readonly about = computed<PickerSubject>(() => {
    const kinds = this.tabs();
    return this.subject() ?? (kinds.length === 1 && kinds[0] === 'property' ? 'properties' : 'constraints');
  });
  /** What the search box finds, said as its caption. */
  protected readonly searchCaption = computed(() => {
    if (!this.tableMode()) return 'bar.findTerms';
    const about = this.about();
    return about === 'constraints' ? 'bar.findConstraints' : `subject.${about}.find`;
  });
  /** Inline authoring mode hides the Cancel/Done footer and emits `constraintsSelected` live on edit. */
  readonly inline = input(false, { transform: booleanAttribute });
  /** Read-only display mode shows only the constraint table without search or editing controls. */
  readonly readOnly = input(false, { transform: booleanAttribute });
  /**
   * Whether ontology rows offer and show per-ontology exclusions. A standalone value constraint
   * states its exclusions in a top-level list instead, so the designer turns them off.
   */
  readonly ontologyExclusions = input(true, { transform: booleanAttribute });
  /**
   * Whether the table offers and states the inactive-term policy. A set of terms to exclude has no
   * policy of its own, so the designer turns it off there.
   */
  readonly inactivePolicy = input(true, { transform: booleanAttribute });
  /**
   * Any subset of the five selectable kinds. When it is omitted, the mode decides: `constraints`
   * enables all five, `constraint` every kind but `property`, and `term` `class` alone.
   */
  readonly termTypes = input<readonly SearchKind[] | undefined, readonly SearchKind[] | undefined>(undefined, {
    transform: plainCopy,
  });
  /** Maximum number of selected table entries; omitted means unlimited. Also accepts a numeric HTML attribute. */
  readonly maximumTerms = input<number | undefined, unknown>(undefined, {
    transform: (value: unknown): number | undefined => {
      if (value === undefined || value === null || value === '') return undefined;
      if (typeof value === 'number') return value;
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed === '' ? undefined : Number(trimmed);
      }
      return Number.NaN;
    },
  });
  /** Why the last attempt to add to or apply the table was refused, kept as a message so it can be redrawn. */
  protected readonly selectionProblem = signal<Message | null>(null);
  /** The same, in the active language. */
  protected readonly selectionError = computed(() => {
    const problem = this.selectionProblem();
    return problem === null ? null : this.localizer.say(problem);
  });
  // Term mode chooses one default, so it never authors a table, whatever else the host sets.
  // Read-only mode always presents the constraint table without search.
  protected readonly tableMode = computed(
    () =>
      this.readOnly() ||
      this.selectionMode() === 'constraints' ||
      (this.selectionMode() !== 'term' && (this.termTypes() !== undefined || this.maximumTerms() !== undefined)),
  );
  protected readonly configurationError = computed<Message | null>(() => {
    if (!this.readOnly() && serverBase(this.terminologyBaseUrl()) === undefined)
      return phrase('errors.terminologyBaseUrl');
    const max = this.maximumTerms();
    if (max !== undefined && (!Number.isSafeInteger(max) || max < 1)) return phrase('errors.maximumTerms');
    const types = this.termTypes();
    if (types !== undefined && (!Array.isArray(types) || types.some((type) => !TAB_ORDER.includes(type))))
      return phrase('errors.termTypes');
    const fieldConstraints = this.fieldConstraints();
    if (
      fieldConstraints !== undefined &&
      fieldConstraints !== null &&
      (!CedarEmbeddableTermPicker.isConstraintSet(fieldConstraints) ||
        validateConstraints(fieldConstraints).some((issue) => issue.code !== 'duplicate'))
    )
      return phrase('errors.fieldConstraints');
    // Constraints the search can take none of would otherwise leave term mode to the host's sources,
    // or to every vocabulary, and offer terms the field refuses. A set with no constraints at all
    // still leaves the search to the sources, as a host from before `fieldConstraints` expects.
    if (
      this.selectionMode() === 'term' &&
      CedarEmbeddableTermPicker.isConstraintSet(fieldConstraints) &&
      fieldConstraints.constraints.length > 0 &&
      searchableConstraints(fieldConstraints).length === 0
    )
      return phrase('errors.fieldConstraints');
    const sources = this.sources();
    if (
      !Array.isArray(sources) ||
      sources.some(
        (source) =>
          !source ||
          typeof source.sourceAcronym !== 'string' ||
          TextPolicy.isBlank(source.sourceAcronym) ||
          (source.version !== undefined &&
            source.version !== 'latest' &&
            (!source.version || typeof source.version.id !== 'string' || TextPolicy.isBlank(source.version.id))),
      )
    )
      return phrase('errors.sources');
    return null;
  });

  /** Editable draft; applying emits the whole set and cancellation changes nothing. */
  readonly constraintSet = input<ControlledTermSet>({ constraints: [], actions: [] });
  readonly constraintsSelected = output<ControlledTermSet>();
  readonly constraintsChanged = output<void>();
  /** Non-bubbling configuration and network diagnostic event for the host page. */
  readonly diagnostic = output<CetpDiagnostic>();
  // Copied by reading, since a framework's reactive Proxy is a constraint set structuredClone refuses.
  protected readonly draft = linkedSignal(() => plainCopy(this.constraintSet()));
  protected readonly displayedDraft = computed(() => displayConstraints(this.draft()));
  readonly validationReport = computed(() => validateConstraints(this.draft(), this.maximumTerms(), this.tabs()));
  /** Public read-only report shape matching CEE and CED (`{ valid, issues }`). */
  get currentValidationReport(): CetpValidationReport {
    const issues = this.validationReport().map((issue) => ({ ...issue }));
    return { valid: issues.length === 0, issues };
  }
  readonly state = new PickerCoordinator();
  /** The constraint rows, counted from 0, whose depth the picker refuses. */
  protected readonly invalidDepths = computed(
    () =>
      new Set(
        this.validationReport()
          .filter((issue) => issue.code === 'depth' && issue.row !== undefined)
          .map((issue) => (issue.row ?? 0) - 1),
      ),
  );
  /**
   * The constraint row, counted from 0, that the message under the table is about, so the row's
   * depth field can be described by it. Null when the message is about the set or an action.
   */
  protected readonly draftErrorRow = computed(() => {
    const issue = this.validationReport()[0];
    if (this.draftError() === null || issue?.row === undefined || !issue.path.startsWith('constraints/')) return null;
    return issue.row - 1;
  });
  protected readonly draftError = computed(() => {
    // A misconfigured host is the one problem worth stating: a draft judged against a limit the host
    // got wrong would only repeat it.
    if (this.configurationError() !== null) return null;
    const issue = this.validationReport()[0];
    if (!issue) return null;
    if (issue.code === 'maximum')
      return phrase(countKey(this.limitKey('tooManyToApply'), this.maximumTerms() ?? 0), {
        maximum: this.maximumTerms(),
      });
    return phrase(
      issue.code === 'shape'
        ? 'errors.constraintShape'
        : issue.code === 'action'
          ? 'errors.invalidAction'
          : 'errors.invalidConstraint',
      { number: issue.row },
    );
  });
  /**
   * Changes the draft as the author edits it, and says so.
   *
   * Only an edit emits `constraintsChanged`. The draft the picker starts with, and one a host sets
   * by replacing `constraintSet`, are the host's own, and announcing them told a host tracking
   * unsaved changes that the author had made one.
   */
  private editDraft(change: (draft: ControlledTermSet) => ControlledTermSet): void {
    if (this.readOnly()) return;
    this.draft.update(change);
    this.constraintsChanged.emit();
    if (this.inline()) {
      this.constraintsSelected.emit(plainCopy(this.draft()));
    }
  }
  protected numberOf(event: Event): number {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    return value.trim() === '' ? Number.NaN : Number(value);
  }

  protected readonly constraintLabel = constraintLabel;
  protected readonly constraintUri = constraintUri;
  protected readonly constraintKind = constraintKind;

  /**
   * The depth of one branch constraint, which is the only field a row edits.
   *
   * It used to take a `Partial<ControlledTermConfig>` and merge it, which said the row
   * could change anything on any kind of constraint — a `Partial` of a bag being the
   * broadest type there is. Depth belongs to a branch and nothing else, so the
   * signature says so and the merge cannot reach another variant.
   */
  protected updateBranchDepth(index: number, searchDepth: number): void {
    this.editDraft((d) => ({
      ...d,
      constraints: d.constraints.map((c, i) =>
        i === index && c?.sourceType === 'ontology-branch' ? { ...c, searchDepth } : c,
      ),
    }));
  }

  /** How one branch selects beneath its root. `is-a` is what a branch stating none selects, so it is left unstated. */
  protected updateBranchOperator(index: number, operator: BranchOperator): void {
    if (!isBranchOperator(operator)) return;
    this.editDraft((d) => ({
      ...d,
      constraints: d.constraints.map((c, i) => {
        if (i !== index || c?.sourceType !== 'ontology-branch') return c;
        if (operator === DEFAULT_BRANCH_OPERATOR) {
          const rest = { ...c };
          delete rest.operator;
          return rest;
        }
        return { ...c, operator };
      }),
    }));
  }

  /** The sentence about the most the table can hold, in the words of what it holds. */
  private limitKey(name: 'tooManyToAdd' | 'tooManyToApply'): string {
    const about = this.about();
    return about === 'constraints' ? `errors.${name}` : `subject.${about}.${name}`;
  }

  /** Whether the set admits obsolete and retired terms. False is what a set stating nothing means, so it is left unstated. */
  protected updateIncludeInactive(includeInactive: boolean): void {
    this.editDraft((d) => {
      if (includeInactive) return { ...d, includeInactive: true };
      const rest = { ...d };
      delete rest.includeInactive;
      return rest;
    });
  }

  /**
   * The `(source, release, termIri)` keys the picker has seen marked obsolete: those an author
   * added from a result that said so, and those on the page of results shown now. Reset whenever
   * the terminology server or host constraint set changes so stale observations cannot carry over.
   */
  private readonly pickedObsolete = linkedSignal<string, ReadonlySet<string>>({
    source: () => `${serverBase(this.terminologyBaseUrl()) ?? ''}\u0000${JSON.stringify(this.constraintSet())}`,
    computation: () => new Set(),
  });
  protected readonly obsoleteTerms = computed<ReadonlySet<string>>(() => {
    const seen = new Set(this.pickedObsolete());
    for (const hit of this.classHits()) {
      if (isClassHit(hit) && hit.obsolete) {
        for (const key of this.obsoleteKeysOf(hit)) seen.add(key);
      }
    }
    return seen;
  });

  private obsoleteKeysOf(hit: ClassHit): readonly string[] {
    const fixed = this.effectiveSources().find(
      (source) => source.sourceAcronym === hit.sourceAcronym && sameSystem(source.sourceSystem, hit.sourceSystem),
    )?.version;
    const served = this.sourceOf(hit)?.version?.id;
    if (fixed && fixed !== 'latest') {
      return [scopedTermKey(hit.sourceSystem, hit.sourceAcronym, fixed.id, hit.termIri)];
    }
    const keys = [scopedTermKey(hit.sourceSystem, hit.sourceAcronym, undefined, hit.termIri)];
    if (served) keys.push(scopedTermKey(hit.sourceSystem, hit.sourceAcronym, served, hit.termIri));
    return keys;
  }

  protected updateSourceExclusions(index: number, exclusions: string[]): void {
    this.editDraft((d) => ({
      ...d,
      constraints: d.constraints.map((c, i) => {
        if (i !== index || (c?.sourceType !== 'ontology' && c?.sourceType !== 'value-set')) return c;
        if (exclusions.length === 0) {
          const rest = { ...c };
          delete rest.exclusions;
          return rest;
        }
        return { ...c, exclusions: [...exclusions] };
      }),
    }));
  }

  protected removeConstraint(index: number): void {
    this.selectionProblem.set(null);
    const removed = this.draft().constraints[index];
    if (removed !== undefined)
      this.announcement.set([passage(this.localizer.t('table.removed', { label: this.constraintLabel(removed) }))]);
    this.editDraft((d) => ({ ...d, constraints: d.constraints.filter((_, i) => i !== index) }));
  }

  protected removeAction(index: number): void {
    this.editDraft((d) => ({ ...d, actions: d.actions.filter((_, i) => i !== index) }));
    this.announcement.set([passage(this.localizer.t('table.actionRemoved', { number: index + 1 }))]);
  }

  private readonly constraintTable = viewChild(ConstraintTableComponent);

  protected applyConstraints(): void {
    if (!this.state.active || this.configurationError()) return;
    // An exclusion typed and not yet added is part of what the author is finishing.
    if (this.constraintTable()?.addTypedExclusions() === false) return;
    if (this.validationReport().length) return;
    const waiting = this.openNotAdded();
    if (waiting !== null && this.askedAbout() !== this.subjectKey(waiting)) {
      this.askedAbout.set(this.subjectKey(waiting));
      const { before, label, after } = this.openNotice()!;
      this.announcement.set([passage(before + label + after)]);
      return;
    }
    this.constraintsSelected.emit(plainCopy(this.draft()));
  }

  /** What this answer's results were added as. One taken out of the table again was not forgotten. */
  private readonly addedHere = linkedSignal<SearchResponse | null, ReadonlySet<string>>({
    source: () => this.response(),
    computation: () => new Set(),
  });

  /** The open result Done has already spoken of, so that a second Done leaves without it. */
  private readonly askedAbout = signal<string | null>(null);

  /**
   * The open result that was not added, or null where there is none to speak of.
   *
   * An author who opens a result and presses Done can take the open row for the choice. Nothing is
   * said of a result the table already names, of one that cannot be added, or when the table is full.
   */
  private readonly openNotAdded = computed<Hit | null>(() => {
    const picked = this.picked();
    if (picked === null || this.marked() === null || !this.tableMode() || this.inline()) return null;
    if (this.staleAnswer() || this.selectionBlocked() !== null) return null;
    const { constraints } = this.draft();
    const maximum = this.maximumTerms();
    if (maximum !== undefined && constraints.length >= maximum) return null;
    if (this.addedHere().has(this.subjectKey(picked))) return null;
    const named = constraints.some(
      (c) =>
        constraintAcronym(c) === picked.sourceAcronym &&
        (picked.type === 'ontology' ? c.sourceType === 'ontology' : constraintUri(c) === this.termIriOf(picked)),
    );
    return named ? null : picked;
  });

  /** What Done says of an open result that was not added, once it has been pressed. */
  protected readonly openNotice = computed(() => {
    const hit = this.openNotAdded();
    if (hit === null || this.askedAbout() !== this.subjectKey(hit)) return null;
    const label =
      hit.type === 'ontology'
        ? this.sourceName(hit)
        : hit.type === 'class' || hit.type === 'property'
          ? hit.termLabel
          : hit.type === 'valueSet'
            ? valueSetName(hit)
            : hit.termBaseLabel;
    const [before, after] = this.around('table.openNotAdded', 'label', { source: hit.sourceAcronym });
    return { before, label, after };
  });

  /** Optional fixed search scope supplied by a host's field constraint. */
  readonly sources = input<readonly SourceSelector[], readonly SourceSelector[]>([], { transform: plainCopy });

  /**
   * The constraints a chosen term must satisfy, for a picker choosing one term for a field.
   *
   * With any that hold terms, a search in term mode looks only within them, through the route the
   * metadata editor offers the field's values by, and the strip above the results names each one.
   * Takes precedence over `sources`, which can say only which ontologies to search. A set with no
   * constraints leaves the search to `sources`. A set whose constraints the search can take none
   * of is refused, as a malformed one is.
   */
  readonly fieldConstraints = input<ControlledTermSet | undefined, ControlledTermSet | undefined>(undefined, {
    transform: plainCopy,
  });
  // Compared by content, as `safeSources` is: a host's equal copy of the set is the same scope, and
  // read as a new one it cancelled the search in the air and cleared the answer on screen.
  protected readonly fieldScope = computed<ControlledTermSet | null>(
    () => {
      const set = this.fieldConstraints();
      if (this.selectionMode() !== 'term' || !CedarEmbeddableTermPicker.isConstraintSet(set)) return null;
      // A constraint the set repeats is searched and shown once; two pins of one ontology stay two.
      const constraints = [...new Map(searchableConstraints(set).map((c) => [constraintIdentity(c), c])).values()];
      return constraints.length
        ? {
            constraints,
            actions: set.actions,
            ...(set.includeInactive === true ? { includeInactive: true } : {}),
            ...(set.composed?.values?.length ? { composed: set.composed } : {}),
          }
        : null;
    },
    { equal: sameContent },
  );

  private static isConstraintSet(value: unknown): value is ControlledTermSet {
    const entry = (candidate: unknown) => !!candidate && typeof candidate === 'object' && !Array.isArray(candidate);
    if (!entry(value)) return false;
    const { constraints, actions } = value as { constraints?: unknown; actions?: unknown };
    // An entry that is not an object, such as a `null` left by a host's own editing, would fail
    // where the search reads it, so the set is refused as a whole before any search is sent.
    return Array.isArray(constraints) && Array.isArray(actions) && constraints.every(entry) && actions.every(entry);
  }
  protected readonly safeSources = computed(
    () =>
      Array.isArray(this.sources())
        ? this.sources().filter((source) => source && typeof source.sourceAcronym === 'string')
        : [],
    { equal: sameEntries },
  );

  protected readonly scopeIndex = linkedSignal(() => {
    this.safeSources();
    return 0;
  });
  protected readonly effectiveSources = computed<readonly SourceSelector[]>(() => {
    const scope = this.fieldScope();
    if (scope) {
      // Every source the constraints name, each at the release it pins: the tree a term opens is read
      // there. One search covers them all, so none is browsed apart from the others. Each is named by
      // the acronym it is served under, which is how a hit names its own source.
      const named = scope.constraints.flatMap((c): SourceSelector[] => {
        const acronym = servedAcronym(constraintAcronym(c));
        return acronym
          ? [
              {
                sourceAcronym: acronym,
                ...(c.sourceSystem ? { sourceSystem: c.sourceSystem } : {}),
                ...(c.version ? { version: { id: c.version.id } } : {}),
              },
            ]
          : [];
      });
      return [
        ...new Map(named.map((source) => [JSON.stringify([sourceKey(source), source.version]), source])).values(),
      ];
    }
    const sources = this.safeSources();
    // The search response groups by acronym, so two releases of one source must
    // be browsed separately to keep the hierarchy and selected term unambiguous.
    const scoped = sources[this.scopeIndex()] ?? sources[0];
    return sources.length > 1 && scoped !== undefined ? [scoped] : sources;
  });

  /**
   * The sources a field pins at more than one release, each with its releases in the order of the
   * field's constraints. A constraint that pins no release adds the latest.
   *
   * The designer lets an author pin one ontology twice in one field, at two releases. A search within
   * the field searches each constraint at its own release and does not say which one a term came
   * from, so a term of such a source is read at each release in turn until one holds it
   * (`releaseOf`).
   */
  private readonly severalReleases = computed<ReadonlyMap<string, readonly (string | undefined)[]>>(() => {
    const scope = this.fieldScope();
    const releases = new Map<string, (string | undefined)[]>();
    if (scope === null) return releases;
    for (const c of scope.constraints) {
      const acronym = servedAcronym(constraintAcronym(c));
      if (!acronym) continue;
      const pinned = releases.get(acronym) ?? [];
      if (!pinned.includes(c.version?.id)) pinned.push(c.version?.id);
      releases.set(acronym, pinned);
    }
    return new Map([...releases].filter(([, pinned]) => pinned.length > 1));
  });

  /**
   * The sources a chosen term may come from, or null where any may.
   *
   * Those the search is held to. A stored move action does not widen them: the server no longer
   * applies moves, so a term a move once placed in the field from another vocabulary is not among
   * the field's values.
   */
  private readonly vocabulary = computed<ReadonlySet<string> | null>(() => {
    const sources = this.effectiveSources();
    if (!sources.length) return null;
    return new Set(sources.map((source) => source.sourceAcronym));
  });

  /**
   * Where the terminology server is.
   *
   * Unset or blank, the picker fails closed without sending requests to the host page's origin
   * (pass `"/"` to target a same-origin proxy).
   */
  readonly terminologyBaseUrl = input<string | null | undefined>(null);

  /** The constraint the author chose, in the shape the template will store. */
  readonly selected = output<SelectedConstraint>();

  /** Emitted when the author closes the picker without choosing anything. */
  readonly cancelled = output<void>();

  /**
   * Emitted when the author asks to leave with Escape while edits have not been applied.
   *
   * The picker stays open. A host that closes on `cancelled` can ask whether the edits may go.
   */
  readonly discardRequested = output<void>();

  /**
   * Escape leaves the picker, which a modal host will expect and an inline one does no harm by.
   *
   * Not while an input method is composing: there Escape dismisses the candidate window, and an
   * author typing a Japanese or Chinese query would lose the picker along with the candidates.
   * Nor when something inside the picker has already acted on the key and said so.
   *
   * Something open inside the picker closes first, one layer a press: a constraint's details, then
   * a source's release history. Focus returns to the control that opened it, since the control the
   * author was on may have closed with it.
   *
   * Leaving the picker keeps its query. Chromium and Firefox erase a search field's text on Escape
   * by default and WebKit does not, so the picker prevents the key's default. An inline host keeps
   * the picker on screen after a cancel, and its query then reads the same in every browser.
   *
   * Escape does not leave a table whose edits have not been applied, since a host closes on
   * `cancelled` and the edits go with it. The picker uses the key, stays open and emits
   * `discardRequested`, and Cancel discards the edits. A composing Escape is then kept from the
   * host too, which could close on it, and its default is left to the input method.
   */
  @HostListener('keydown', ['$event'])
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.isComposing) {
      if (this.hasUnappliedEdits()) event.stopPropagation();
      return;
    }
    if (this.closeInnermost(event.composedPath())) {
      event.stopPropagation();
      event.preventDefault();
      return;
    }
    if (this.readOnly()) return;
    event.stopPropagation();
    event.preventDefault();
    if (this.hasUnappliedEdits()) this.discardRequested.emit();
    else this.cancelled.emit();
  }

  /**
   * Whether the table differs from the set the host gave and leaving would lose the difference.
   *
   * An inline picker has emitted each edit as it was made, so it has none to lose. A table edited
   * back to the host's set has none either.
   */
  protected readonly hasUnappliedEdits = computed(
    () =>
      this.tableMode() &&
      !this.inline() &&
      !this.readOnly() &&
      (this.constraintTable()?.hasTypedExclusions() === true || !sameContent(this.draft(), this.constraintSet())),
  );

  /** Closes the open details or release history the key was pressed in, saying whether it did. */
  private closeInnermost(path: readonly EventTarget[]): boolean {
    const elements = path.filter((target): target is HTMLElement => target instanceof HTMLElement);
    const details = elements.find((element): element is HTMLDetailsElement => element instanceof HTMLDetailsElement);
    if (details?.open) {
      details.open = false;
      details.querySelector<HTMLElement>(':scope > summary')?.focus();
      return true;
    }
    const history = elements.find((element) => element.classList.contains('history'));
    if (history === undefined || this.historyFor() === null) return false;
    let row = history.parentElement;
    while (row !== null && row.querySelector('button.of[aria-expanded="true"]') === null) row = row.parentElement;
    this.historyFor.set(null);
    afterNextRender(() => row?.querySelector<HTMLElement>('button.of')?.focus(), { injector: this.injector });
    return true;
  }

  protected readonly text = linkedSignal(() => this.query());

  /**
   * The text a search sends, which white space around the query does not change.
   *
   * Its own signal so that what reads it follows the query rather than every keystroke. Read from
   * the raw text, a space typed after an answered query sent the same search again, and the answer
   * cleared the open group and the marked row.
   */
  protected readonly queryText = computed(() => trimmedQuery(this.text()));
  protected readonly activeTab = signal<SearchKind>('class');
  protected readonly response = signal<SearchResponse | null>(null);
  private static readonly EMPTY_HITS: readonly Hit[] = [];
  private static readonly EMPTY_SOURCES: readonly SourceBlock[] = [];
  private static readonly hitKeys = new WeakMap<Hit, string>();
  private static readonly AMBIGUOUS_RELEASE = Symbol('AMBIGUOUS_RELEASE');

  private readonly sourcesList = computed<readonly SourceBlock[]>(
    () => this.response()?.sources ?? CedarEmbeddableTermPicker.EMPTY_SOURCES,
  );
  private readonly classHits = computed<readonly Hit[]>(
    () => this.response()?.results.class?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS,
  );
  private readonly branchHits = computed<readonly Hit[]>(
    () => this.response()?.results.branch?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS,
  );
  private readonly ontologyHits = computed<readonly Hit[]>(
    () => this.response()?.results.ontology?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS,
  );
  private readonly propertyHits = computed<readonly Hit[]>(
    () => this.response()?.results.property?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS,
  );
  private readonly valueSetHits = computed<readonly Hit[]>(
    () => this.response()?.results.valueSet?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS,
  );

  private readonly pageSeenKeys: Partial<Record<SearchKind, { readonly source: readonly Hit[]; keys: Set<string> }>> =
    {};

  /**
   * The answer's source blocks by the system and acronym that address them, and by acronym alone,
   * the first of any that share one.
   *
   * Every row asks for its source several times a pass, and a list merged from the narrowing
   * panel's ranking can hold a thousand sources, so finding one by walking the list cost a thousand
   * comparisons a question. The acronym alone serves what the server addresses by acronym alone,
   * which is a source's releases and the trees read at them.
   */
  private readonly sourceIndex = computed(() => {
    const bySource = new Map<string, SourceBlock>();
    const byAcronym = new Map<string, SourceBlock>();
    for (const source of this.sourcesList()) {
      const key = sourceKey(source);
      if (!bySource.has(key)) bySource.set(key, source);
      if (!byAcronym.has(source.sourceAcronym)) byAcronym.set(source.sourceAcronym, source);
    }
    return { bySource, byAcronym };
  });
  /** The question `response` answers, which is not the one being asked while a search is under way. */
  private readonly answered = signal<string | null>(null);
  // Keep the existing rows for layout during a refresh, but never select or report them
  // under the new query, field constraints or terminology server.
  protected readonly staleAnswer = computed(() => this.answered() !== null && !this.answerIsCurrent());
  protected readonly error = signal<Message | null>(null);
  protected readonly loadMoreError = signal<{ readonly kind: SearchKind; readonly message: Message } | null>(null);
  protected readonly searching = signal(false);

  /**
   * The tab a page is being appended to, as against a search being run, or null where none is.
   *
   * Its own signal because the two read differently at the bottom of the list: appending is "more
   * of what you are looking at", and a first search has nothing yet to be more of. The status line
   * under the tabs says a search is running; this says the list is growing. Which list, because the tail is the
   * foot of the tab on screen: a page read for the tab an author had left said it was reading more
   * of the one they had moved to.
   */
  protected readonly appendingTo = signal<SearchKind | null>(null);

  /**
   * What the picker last said to someone who cannot see the list change, in the language it was
   * said in.
   *
   * One live region says every outcome, so nothing is announced twice: a search starting, its
   * answer, a failure, the list growing and the list ending. The lines on screen that say the same
   * things are not live themselves. It is written when an outcome happens rather than derived from
   * what is on screen, so switching tabs or typing says nothing, and a search is said once, after
   * the debounce.
   *
   * Held as passages, so a sentence the terminology server wrote is said in English inside a
   * Hungarian announcement.
   */
  protected readonly announcement = signal<readonly Passage[]>([]);

  /**
   * The group open on each tab, by the label or key that tab folds its rows by.
   *
   * Per tab, as the picks are. The terms tab and the branches tab fold by label, so one signal for
   * both opened a branch group as the author opened the term of the same name.
   */
  private readonly expandedByTab = signal<Readonly<Partial<Record<SearchKind, string | null>>>>({});
  protected readonly expanded = computed(() => this.expandedByTab()[this.activeTab()] ?? null);

  /**
   * The row an author has clicked.
   *
   * Choosing a constraint is two acts rather than one: a click marks a row, a second confirms it.
   * A single click that emitted would make every mis-aimed click a decision, and the rows are one
   * line tall and adjacent.
   */
  protected readonly marked = signal<Hit | null>(null);

  /**
   * What would go on the field, which is not always the row whose panel is open.
   *
   * Marking a row picks it and opens its panel; clicking a term inside that panel's tree picks the
   * term without closing the panel it was found in. Two signals rather than one, because the panel
   * belongs to a row and the choice belongs to whatever was last pointed at.
   */
  private readonly picksByTab = signal<Readonly<Partial<Record<SearchKind, Hit | null>>>>({});
  protected readonly picked = computed(() => this.picksByTab()[this.activeTab()] ?? null);

  /** A pick belongs to the tab where it was made, including terms reached inside a branch tree. */
  protected setPick(hit: Hit | null): void {
    this.picksByTab.update((picks) => ({ ...picks, [this.activeTab()]: hit }));
  }

  /**
   * Which page each tab is showing.
   *
   * Per tab rather than one for the picker: the tabs count different things and an author reading
   * page three of the terms has not asked to be on page three of the ontologies. Paging fetches
   * that one type rather than repeating the search, which is also why a later page's sources have
   * to be merged into the envelope — a row on page three names an ontology page one never did.
   */
  protected readonly pages = signal<Readonly<Partial<Record<SearchKind, number>>>>({});

  /** Tabs whose last page came back short, which is the only signal that a list has ended. */
  private readonly exhausted = signal<Readonly<Partial<Record<SearchKind, boolean>>>>({});

  /** The scrolling list, which the top-up measures against its own box. */
  private readonly list = viewChild<ElementRef<HTMLElement>>('list');

  /**
   * The ontologies the search is narrowed to, in the order the author added them.
   *
   * One filter for every tab rather than one per tab: an author who has decided the field belongs
   * to NCIT has decided it for the terms and the branches alike. Narrowing does not change the kind
   * of search — the server keeps the same index, matching and paging — so the results an author was
   * reading do not shift underneath them, they only get shorter.
   */
  protected readonly narrowedTo = signal<readonly SourceRef[]>([]);

  /** The chip's words for the ontologies the results are narrowed to: their acronyms. */
  protected readonly narrowedNames = computed(() =>
    this.narrowedTo()
      .map((source) => source.sourceAcronym)
      .join(', '),
  );

  /** The narrowing panel's candidates, ranked by matching terms rather than by name. */
  protected readonly candidates = signal<readonly OntologyHit[]>([]);

  /**
   * What the candidates were ranked against, so the panel knows when they are stale: the text, and
   * the server that ranked it. Another server holds other ontologies with other counts. A ranking
   * that fails or is cancelled leaves it as it was.
   */
  private readonly candidatesFor = signal<string | null>(null);

  /** What the ranking in the air was asked for, or null where none is. */
  private rankingFor: string | null = null;

  /** How the narrowing panel orders its ontology candidates: by match count, relevance, or A–Z. */
  protected readonly narrowingOrder = signal<'matches' | 'relevance' | 'alpha'>('matches');

  private narrowingServerOrder(): 'matches' | 'relevance' {
    return this.narrowingOrder() === 'relevance' ? 'relevance' : 'matches';
  }

  protected setNarrowingOrder(order: 'matches' | 'relevance' | 'alpha'): void {
    if (this.narrowingOrder() === order) return;
    this.narrowingOrder.set(order);
    if (order !== 'alpha' && this.choosingNarrowing() && this.candidatesFor() !== this.candidateKey()) {
      void this.loadCandidates();
    }
  }

  private candidateKey(order = this.narrowingServerOrder()): string {
    return JSON.stringify([trimmedQuery(this.text()), serverBase(this.terminologyBaseUrl()) ?? null, order]);
  }

  /**
   * Whether the candidates are the ranking of the text on screen.
   *
   * The panel says that no ontology holds a match only then. Said at any other time, the sentence
   * stood beside a ranking that had failed, or in place of one that had been cancelled.
   */
  protected readonly rankedForText = computed(() => this.candidatesFor() === this.candidateKey());

  /** The candidates' source blocks by the pair that addresses each, which name them. */
  private readonly candidateSources = signal<ReadonlyMap<string, SourceBlock>>(new Map());

  /** Whether a ranking is on its way, which the panel says rather than claiming no ontology matched. */
  protected readonly loadingCandidates = signal(false);
  protected readonly candidatesError = signal<Message | null>(null);
  private candidateTicket = 0;

  /** What the panel has ticked, which becomes the filter on Apply and is dropped on Cancel. */
  protected readonly narrowingDraft = signal<readonly SourceRef[]>([]);
  protected readonly drafted = computed<ReadonlySet<string>>(() => new Set(this.narrowingDraft().map(sourceKey)));

  private readonly narrowingChip = viewChild<ElementRef<HTMLElement>>('narrowingChip');
  private readonly narrowingPopover = viewChild<ElementRef<HTMLElement>>('narrowingPopover');

  /** What the narrowing panel's list is being narrowed to, by acronym or by name. */
  protected readonly narrowingFilter = signal('');

  // The finder always looks up ontology names independently of the term. Keep
  // its results separate from term counts, the main answer and ranking telemetry.
  protected readonly findingNames = signal(false);
  protected readonly nameLookupError = signal<Message | null>(null);
  private readonly nameMatches = signal<readonly OntologyHit[]>([]);
  private readonly sourceNames = linkedSignal<string | null, Map<string, string>>({
    source: () => serverBase(this.terminologyBaseUrl()) ?? null,
    computation: () => new Map(),
  });
  protected readonly finderQuery = computed(() => trimmedQuery(this.narrowingFilter()));
  protected readonly canFindNames = computed(() => !hasFewerGraphemes(this.finderQuery(), MIN_RANKING_QUERY));

  protected readonly showTermRanking = computed(() => !this.finderQuery() && this.rankable());
  protected readonly showMatchCounts = computed(
    () =>
      this.showTermRanking() && this.rankedForText() && this.candidates().some((hit) => hit.matchCount !== undefined),
  );

  protected readonly panelRows = computed(() => {
    if (this.showTermRanking()) return this.visibleCandidateVMs();
    const rows = this.finderQuery() ? this.nameMatches() : this.narrowingDraft();
    return rows.map((candidate) => {
      const key = sourceKey(candidate);
      const name = this.sourceNames().get(key) ?? this.candidateName(candidate);
      return { candidate, key, name: name === candidate.sourceAcronym ? '' : name, countText: '' };
    });
  });

  /**
   * Each candidate with its display strings and folded search keys, computed once per ranking
   * or language change rather than re-folding or formatting counts on every keystroke or checkbox tick.
   */
  protected readonly candidateVMs = computed<readonly CandidateVM[]>(() => {
    this.localizer.language();
    const sources = this.candidateSources();
    let fallback: ReadonlyMap<string, SourceBlock> | undefined;
    return this.candidates().map((candidate) => {
      const key = sourceKey(candidate);
      let rawName = sources.get(key)?.sourceName;
      if (rawName === undefined) {
        fallback ??= this.sourceIndex().bySource;
        rawName = fallback.get(key)?.sourceName;
      }
      const name = rawName === undefined || rawName === candidate.sourceAcronym ? '' : rawName;
      return {
        candidate,
        key,
        name,
        countText: candidate.matchCount === undefined ? '' : this.localizer.number(candidate.matchCount),
      };
    });
  });

  /** Sorting here applies only to the main query. Name searches have their own order. */
  protected readonly visibleCandidateVMs = computed<readonly CandidateVM[]>(() => {
    const all = this.candidateVMs();
    return this.narrowingOrder() === 'alpha'
      ? [...all].sort((a, b) => a.candidate.sourceAcronym.localeCompare(b.candidate.sourceAcronym))
      : all;
  });

  protected readonly visibleCandidates = computed<readonly OntologyHit[]>(() => {
    const all = this.candidateVMs();
    const visible = this.visibleCandidateVMs();
    return visible === all ? this.candidates() : visible.map((vm) => vm.candidate);
  });
  protected readonly choosingNarrowing = signal(false);

  /**
   * Empty rows that hold the narrowing list at the height of its whole ranking, up to the rows it
   * shows before it scrolls, whatever the finder hides. Without them the panel's foot rose and fell
   * with every keystroke typed into the finder. A message in place of the rows takes one of them.
   */
  protected readonly reservedRows = computed<readonly number[]>(() => {
    if (!this.rankable()) return [];
    const held = Math.min(NARROWING_ROWS, this.candidates().length);
    const shown = Math.max(this.panelRows().length, 1);
    return Array.from({ length: Math.max(0, held - shown) }, (_, i) => i);
  });

  /**
   * The version an author has stepped an ontology to, keyed by acronym.
   *
   * Absent means latest, and absent is what a constraint records: freeze-on-publish resolves an
   * unpinned constraint at publish time, so latest keeps meaning latest until the template is
   * published. An entry appears only when the author steps off latest, which is the difference
   * between accepting the default and choosing today's version.
   *
   * Held for the group of rows it was chosen in, and dropped with the answer. Held for the ontology
   * alone, a MONDO release chosen for "asthma" was still in force when "influenza" was opened, and
   * went on the field with a term the author had chosen no release for.
   */
  private readonly pinsByGroup = signal<ReadonlyMap<string, ReadonlyMap<string, VersionInfo>>>(new Map());
  /** The label last opened on each tab. A closed group keeps its releases, since its pick is still in the bar. */
  private readonly lastOpened = signal<Readonly<Partial<Record<SearchKind, string>>>>({});
  private readonly pinGroup = computed(() => `${this.activeTab()}\u0000${this.lastOpened()[this.activeTab()] ?? ''}`);
  private readonly pinned = computed(() => this.pinsByGroup().get(this.pinGroup()) ?? NO_PINS);

  private setPins(pins: ReadonlyMap<string, VersionInfo>): void {
    this.pinsByGroup.update((groups) => new Map(groups).set(this.pinGroup(), pins));
  }

  /**
   * The releases each source's property panel read, so that a property chosen at one records that
   * release's date and declared version beside its hash, as a stepped ontology release does.
   */
  private readonly propertyReleases = signal<ReadonlyMap<string, readonly VersionInfo[]>>(new Map());

  /** Version histories, fetched once per ontology when a row first steps. */
  private readonly histories = signal<ReadonlyMap<string, readonly VersionInfo[]>>(new Map());

  /**
   * Where each marked term sits, once read, or why there is no tree.
   *
   * The outcome rather than the tree: a term absent from the pinned release and a request that
   * failed are different things to tell an author, and both used to be one held null.
   */
  private readonly hierarchies = signal<ReadonlyMap<string, HierarchyOutcome>>(new Map());

  /** The hierarchy reads in the air, by term, release and the question each was asked for. */
  private readonly hierarchyReads = new Map<string, { readonly acronym: string; readonly read: Promise<void> }>();

  /** What each opened node of a tree holds, read as it opens. */
  private readonly nodes = signal<ReadonlyMap<string, Hierarchy | null>>(new Map());

  /** Which nodes of the tree are open. Keyed by source and IRI, so two trees cannot collide. */
  private readonly openNodes = signal<ReadonlySet<string>>(new Set());

  /** The ontology whose release history is open beneath its row. One at a time. */
  protected readonly historyFor = signal<string | null>(null);

  protected readonly tabs = computed<readonly SearchKind[]>(
    () =>
      this.termTypes() === undefined
        ? this.selectionMode() === 'term'
          ? ['class']
          : this.selectionMode() === 'constraint'
            ? TAB_ORDER.filter((type) => type !== 'property')
            : TAB_ORDER
        : TAB_ORDER.filter((type) => Array.isArray(this.termTypes()) && this.termTypes()?.includes(type)),
    { equal: sameEntries },
  );

  private debounce?: ReturnType<typeof setTimeout>;
  private narrowingTimer?: ReturnType<typeof setTimeout>;
  private topUpTimer?: ReturnType<typeof setTimeout>;
  private inFlight?: AbortController;
  private candidatesInFlight?: AbortController;
  /** Whether a release step is currently re-checking a browsed term across releases. */
  private readonly following = signal<string | null>(null);
  /**
   * The reads a question's rows make of where terms sit: a tree, a value set, a node opened on it.
   *
   * Their answers were already discarded once the question changed. They are also cancelled now,
   * because each held one of the six connections a browser opens to a server, and a few quick
   * clicks and a new query could leave the next search queued behind reads nobody would see.
   */
  private treeReads = new AbortController();
  /** Per-(acronym, release) abort controllers so stepping a release cancels superseded fetches on the wire. */
  private readonly releaseReads = new Map<string, AbortController>();

  private readSignal(acronym: string, release: string | undefined): AbortSignal {
    const key = `${acronym}\u0000${release ?? ''}`;
    let controller = this.releaseReads.get(key);
    if (!controller || controller.signal.aborted) {
      controller = new AbortController();
      this.releaseReads.set(key, controller);
    }
    return AbortSignal.any([this.treeReads.signal, controller.signal]);
  }

  /**
   * The release each source last answered with, for a table row that pins none. Each release is the
   * server's, so the map starts again when the picker is pointed at another one, and holds at most
   * one entry for each source that server serves.
   */
  private readonly observedVersions = linkedSignal<string | null, Map<string, VersionInfo>>({
    source: () => serverBase(this.terminologyBaseUrl()) ?? null,
    computation: () => new Map(),
  });

  private hashKey(system: string | undefined, acronym: string): string {
    return JSON.stringify([systemOf(system), acronym]);
  }

  constructor() {
    const shadow = this.host.nativeElement.shadowRoot;
    const onShadowClick = (event: Event) => this.onRowChromeClick(event as MouseEvent);
    const onShadowDblClick = (event: Event) => this.onRowChromeDblClick(event as MouseEvent);
    shadow?.addEventListener('click', onShadowClick);
    shadow?.addEventListener('dblclick', onShadowDblClick);
    inject(DestroyRef).onDestroy(() => {
      shadow?.removeEventListener('click', onShadowClick);
      shadow?.removeEventListener('dblclick', onShadowDblClick);
      clearTimeout(this.debounce);
      clearTimeout(this.narrowingTimer);
      clearTimeout(this.topUpTimer);
      this.inFlight?.abort();
      this.candidatesInFlight?.abort();
      this.stopFollowingScrolls();
      this.state.dispose();
      for (const request of this.nodeInFlight.values()) request.abort();
      this.treeReads.abort();
    });
    // The panel belongs to the narrowing chip, which a field's constraints or the host's sources
    // replace with a fixed scope. The panel closes with the chip, so neither its state nor its
    // scroll listener outlives it.
    effect(() => {
      if (this.readOnly() || this.fieldScope() || this.effectiveSources().length) {
        untracked(() => this.closeNarrowing(false));
      }
    });
    effect(() => {
      const sources = this.response()?.sources ?? [];
      this.observedVersions.update((previous) => {
        let next: Map<string, VersionInfo> | null = null;
        for (const source of sources) {
          const version = source.version;
          if (!version?.id) continue;
          const key = this.hashKey(source.sourceSystem, source.sourceAcronym);
          const known = (next ?? previous).get(key);
          if (
            known?.id === version.id &&
            known.declaredVersion === version.declaredVersion &&
            known.effectiveDate === version.effectiveDate
          )
            continue;
          next ??= new Map(previous);
          next.set(key, version);
        }
        return next ?? previous;
      });
    });
    // A new question cancels whatever the last one still has in the air, and nothing more. What
    // the last one answered stays on screen until this one is answered (`settle`): emptying the
    // list on every keystroke collapsed the dialog around it, said "No terms match" before anything
    // was asked, and rebuilt every row a quarter of a second later.
    effect(() => {
      this.question();
      this.state.reset();
      for (const request of this.nodeInFlight.values()) request.abort();
      this.nodeInFlight.clear();
      this.treeReads.abort();
      this.treeReads = new AbortController();
      this.releaseReads.clear();
      this.hierarchyReads.clear();
      this.inFlight?.abort();
      this.candidatesInFlight?.abort();
      this.following.set(null);
      this.appendingTo.set(null);
      this.loadMoreError.set(null);
    });

    // A host that names a terminology server does so before the first search, and
    // may change it; either way the client follows the input rather than reading
    // it once at construction.
    effect(() => {
      this.client.setBaseUrl(this.terminologyBaseUrl());
      this.pinsByGroup.set(new Map());
      this.propertyReleases.set(new Map());
    });

    effect((onCleanup) => {
      if (!this.choosingNarrowing() || this.showTermRanking()) return;
      this.terminologyBaseUrl();
      const query = this.finderQuery();
      this.nameMatches.set([]);
      this.nameLookupError.set(null);
      this.findingNames.set(this.canFindNames());
      if (!this.canFindNames()) return;
      const controller = new AbortController();
      const timer = setTimeout(() => void this.findOntologyNames(query, controller), DEBOUNCE_MS);
      onCleanup(() => {
        clearTimeout(timer);
        controller.abort();
      });
    });
    // A row names its source's release, and some of what it shows belongs to that release: a branch
    // counts what lies under it there (`descendantsOf`), and a row with a twin from its own ontology
    // is told apart by its parent there (`parentOf`). The search read the current release, so such a
    // row of a pinned source reads its own release as its group opens. The marked row and the picked
    // one read it anyway, unless another group was opened while they did.
    effect(() => {
      const label = this.expanded();
      const pins = this.pinned();
      const tab = this.activeTab();
      if (label === null) return;
      const hits: readonly (ClassHit | BranchHit)[] =
        tab === 'branch'
          ? (this.branchGroups().find((candidate) => candidate.label === label)?.hits ?? [])
          : tab === 'class'
            ? (this.labelGroups().find((candidate) => candidate.key === label)?.hits ?? [])
            : [];
      untracked(() => {
        for (const hit of hits) {
          const shown = hit.type === 'branch' || CedarEmbeddableTermPicker.twinsOf(hits, hit).length > 1;
          const unread = this.isMarked(hit) && this.hierarchyOutcomeOf(hit) === undefined;
          if (unread || (shown && pins.has(hit.sourceAcronym))) void this.readHierarchy(hit);
        }
        const picked = this.picked();
        if (picked?.type === 'class' && pins.has(picked.sourceAcronym)) void this.readHierarchy(picked);
      });
    });
    effect(() => {
      this.constraintSet();
      this.selectionProblem.set(null);
    });

    // Each picker holds its own translation service, so this changes the language of this element
    // alone. The maps are bundled, so the switch completes before the next render.
    effect(() => this.localizer.use(this.language()));

    // What was last announced was said in the old language, and is cleared rather than said again
    // in the new one.
    effect(() => {
      this.language();
      untracked(() => this.announcement.set([]));
    });

    // A failure, a refusal and the reason a short query was not sent are shown as a notice and
    // said as they arrive. The message is said in the language of the moment it arrived.
    effect(() => {
      const message = this.error();
      if (message !== null) {
        untracked(() => {
          this.announcement.set([this.localizer.passage(message)]);
          const code = typeof message === 'string' ? 'serverError' : message.key;
          const severity = code === 'errors.terminologyNotConfigured' ? 'warning' : 'error';
          this.diagnostic.emit({ severity, code, message: this.localizer.say(message) });
        });
      }
    });

    effect(() => {
      const message = this.configurationError();
      if (message !== null) {
        untracked(() => {
          const code = typeof message === 'string' ? 'configurationError' : message.key;
          this.diagnostic.emit({ severity: 'error', code, message: this.localizer.say(message) });
        });
      }
    });

    effect(() => {
      if (this.readOnly()) {
        clearTimeout(this.debounce);
        this.inFlight?.abort();
        untracked(() => this.searching.set(false));
        return;
      }
      this.terminologyBaseUrl();
      this.configurationError();
      this.narrowedTo();
      // The mode is part of the question, so a change of it cancels the search in the air. It sends
      // the search again even where the tabs and the scope stay as they were, because the answer's
      // marked row, open history and picks were made under the other mode.
      this.selectionMode();
      const tabs = this.tabs();
      if (!tabs.includes(untracked(() => this.activeTab()))) this.activeTab.set(tabs[0] ?? 'class');
      const query = this.queryText();
      this.effectiveSources();
      const belowFloor = this.belowFloor();
      clearTimeout(this.debounce);
      // A query too short to send or empty is not searched, so nothing is under way while
      // the picker waits to say so. The search the last query had in the air was cancelled with it.
      if (query.length === 0 || belowFloor) untracked(() => this.searching.set(false));
      this.debounce = setTimeout(
        () => (belowFloor ? this.declineCorpusWide() : void this.run(query)),
        belowFloor ? SHORT_QUERY_MS : DEBOUNCE_MS,
      );
    });
  }

  /**
   * Says why nothing was searched, without asking.
   *
   * The server would refuse a one-character corpus-wide search and explain itself, but it allows
   * two, and this declines at three. Answering here rather than being told keeps one rule with one
   * wording, and spares the request that was only ever going to be expensive or refused.
   */
  private declineCorpusWide(): void {
    this.inFlight?.abort();
    // The panel ranks ontologies from two characters, one fewer than the search needs, so a ranking
    // of this text, or one on its way, is kept. Anything older is cleared, and an open panel asks
    // for the ranking of this text, as it does when a search is answered.
    const key = this.candidateKey();
    const ranking = this.rankingFor === key && this.candidatesInFlight?.signal.aborted === false;
    if (this.candidatesFor() !== key && !ranking) {
      this.clearCandidates();
      if (this.choosingNarrowing()) void this.loadCandidates();
    }
    this.settle(null);
    this.searching.set(false);
    this.error.set(phrase(countKey('errors.corpusQueryTooShort', MIN_CORPUS_QUERY), { count: MIN_CORPUS_QUERY }));
  }

  private clearCandidates(): void {
    this.candidatesInFlight?.abort();
    this.candidates.set([]);
    this.candidateSources.set(new Map());
    this.candidatesFor.set(null);
    this.candidatesError.set(null);
  }

  /**
   * Puts the answer to the current question on screen, and forgets everything the last one was about.
   *
   * The rows, the open group, the marked row and its panels belong to the answer rather than to the
   * question, so they go when it is replaced and not when the text changes.
   */
  private settle(response: SearchResponse | null): void {
    delete this.pageSeenKeys.class;
    delete this.pageSeenKeys.branch;
    delete this.pageSeenKeys.ontology;
    delete this.pageSeenKeys.property;
    delete this.pageSeenKeys.valueSet;
    this.pinsByGroup.set(new Map());
    this.lastOpened.set({});
    this.histories.set(new Map());
    this.hierarchies.set(new Map());
    this.hierarchyReads.clear();
    this.propertyReleases.set(new Map());
    this.nodes.set(new Map());
    this.drainedNodes.clear();
    this.openNodes.set(new Set());
    this.historyFor.set(null);
    this.loadMoreError.set(null);
    this.selectionProblem.set(null);
    this.picksByTab.set({});
    this.marked.set(null);
    this.expandedByTab.set({});
    this.pages.set({});
    // A first page that came back short is the whole list, so nothing is asked for after it.
    this.exhausted.set(
      Object.fromEntries(
        TAB_ORDER.filter((kind) => {
          const results = response?.results[kind];
          return results !== undefined && CedarEmbeddableTermPicker.endsList(results);
        }).map((kind) => [kind, true]),
      ),
    );
    this.response.set(response);
    this.answered.set(this.question());
  }

  /**
   * Whether the rows on screen answer the question now being asked.
   *
   * They do not while a new search is on its way, and a page fetched then would be the next page of
   * a query nobody is asking any more.
   */
  private answerIsCurrent(): boolean {
    return this.answered() === this.question();
  }

  /**
   * The signal of the query being answered, so a request made alongside the search dies with it.
   *
   * Not a new controller: a page or a candidate list is fetched *for* the current query, and
   * starting its own would cancel the search it was asked beside. Cancelling is the search's job,
   * and it does it whenever the query changes.
   */
  private alongside(): AbortSignal | undefined {
    return this.inFlight?.signal;
  }

  /** Whether the query a request was made for is still the one on screen. */
  private stale(query: string): boolean {
    return trimmedQuery(this.text()) !== query;
  }

  private question(): string {
    return JSON.stringify([
      this.queryText(),
      serverBase(this.terminologyBaseUrl()) ?? null,
      this.selectionMode(),
      this.fieldScope(),
      this.effectiveSources(),
      this.tabs(),
      this.narrowedTo(),
      this.configurationError(),
    ]);
  }

  private treeQuestion(acronym: string): string {
    // Where the field pins the source at several releases, the one on screen follows from what the
    // reads found, and a read at one of them is not made stale by another answering.
    const release = this.severalReleases().get(acronym) ?? this.hierarchyVersion(acronym);
    return JSON.stringify([this.question(), release]);
  }

  private async run(query: string): Promise<void> {
    // Cancel rather than let a slower earlier query land on top of a faster later one.
    this.inFlight?.abort();
    if (!this.state.active) return;
    const operation = this.state.begin('search', () => this.question());
    this.appendingTo.set(null);
    this.loadMoreError.set(null);
    if (query.length === 0 || this.configurationError() || !this.tabs().length) {
      if (query.length === 0) this.clearCandidates();
      this.settle(null);
      this.error.set(null);
      this.searching.set(false);
      this.announcement.set([]);
      return;
    }
    if (serverBase(this.terminologyBaseUrl()) === null) {
      this.settle(null);
      this.searching.set(false);
      this.error.set(phrase('errors.terminologyNotConfigured'));
      return;
    }
    const controller = new AbortController();
    this.inFlight = controller;
    this.searching.set(true);
    this.announcement.set([passage(this.localizer.t('status.searching'))]);
    // Whatever the last query was told, this one has not been told anything yet. Left standing, a
    // refusal sat under "searching…" as though it were this query's answer.
    this.error.set(null);
    try {
      const response = await this.ask(
        {
          query,
          pageSize: PAGE_SIZE,
          sources: this.sourceSelectors(),
          types: this.tabs(),
        },
        controller.signal,
      );
      if (!operation.current() || controller.signal.aborted) return;
      operation.finish();
      this.settle(response);
      this.topUp(this.activeTab());
      this.error.set(null);
      this.announcement.set(this.outcome());
      // The ontologies on offer rank against the text, so new text makes them stale. An open panel
      // refills in place, keeping its rows until the new ones arrive; a closed one asks again when it
      // next opens. Narrowing re-asks with the same text, and leaves them as they are.
      const candidateKey = this.candidateKey();
      const ranking = this.rankingFor === candidateKey && this.candidatesInFlight?.signal.aborted === false;
      if (this.choosingNarrowing() && this.candidatesFor() !== candidateKey && !ranking) {
        void this.loadCandidates();
      }
    } catch (failure: unknown) {
      if (!operation.current() || controller.signal.aborted) {
        return;
      }
      operation.fail();
      this.settle(null);
      this.error.set(messageOf(failure, phrase('errors.searchFailed')));
    } finally {
      if (operation.current() && !controller.signal.aborted) {
        this.searching.set(false);
      }
    }
  }

  /** The badge: the collapsed count where the server offers one, else the hit count. */
  protected readonly counts = computed<Partial<Record<SearchKind, string>>>(() => {
    const results = this.response()?.results;
    if (!results) {
      return {};
    }
    const counts: Partial<Record<SearchKind, string>> = {};
    for (const kind of TAB_ORDER) {
      const type = results[kind];
      if (!type) {
        continue;
      }
      // Terms and branches both fold, so both badges count distinct labels rather than hits. The
      // hit count saturates on any query worth typing and says the same thing every time.
      const collapsed = type.distinctLabelCount;
      const value = collapsed ?? type.totalCount;
      const capped = collapsed === undefined ? type.countCapped : type.distinctLabelCountCapped;
      const shown = this.localizer.number(value);
      counts[kind] = capped ? `${shown}+` : shown;
    }
    return counts;
  });

  /**
   * What an answered search says aloud, in the order the screen shows it: the count on each tab,
   * each source that was not searched, and the open tab's sentence when it holds nothing.
   */
  private outcome(): readonly Passage[] {
    const counts = this.counts();
    const tabs = this.tabs()
      .filter((tab) => counts[tab] !== undefined)
      .map((tab) => `${this.localizer.t(`tabs.${tab}`)} ${counts[tab]}`);
    const said: (readonly Passage[])[] = tabs.length
      ? [[passage(this.localizer.t('status.results', { counts: tabs.join(', ') }))]]
      : [];
    for (const source of this.unavailable()) said.push(this.unsearched(source));
    const empty = this.emptyKey(this.activeTab());
    if (empty !== null) said.push([passage(this.localizer.t(empty))]);
    return said.flatMap((sentence, index) => (index ? [passage(' '), ...sentence] : sentence));
  }

  /** What the notice for a source that was not searched says, with the server's reason in English. */
  protected unsearched(source: SourceBlock): readonly Passage[] {
    const acronym = source.sourceAcronym;
    return source.reason === undefined
      ? [passage(this.localizer.t('status.unavailable', { acronym, reason: source.reason }))]
      : this.within('status.unavailable', 'reason', source.reason, { acronym });
  }

  /** The sentence a tab's list shows in place of rows when it holds none, or null when it holds some. */
  private emptyKey(tab: SearchKind): string | null {
    switch (tab) {
      case 'class':
        return this.labelGroups().length ? null : 'results.noTerms';
      case 'branch':
        return this.branchGroups().length ? null : 'results.noBranches';
      case 'ontology':
        return this.ontologies().length ? null : 'results.noOntologies';
      case 'valueSet':
        return this.valueSets().length ? null : 'results.noValueSets';
      case 'property':
        // A property search that failed says so in an alert of its own instead.
        return this.propertyGroups().length || this.response()?.errors?.property ? null : 'results.noProperties';
    }
  }

  /**
   * Whether a label is a bare code rather than a name.
   *
   * Some ontologies put an identifier where the name belongs and keep every human phrasing as a
   * synonym — OCHV, the consumer health vocabulary, labels a concept 6188 and records "HIV disease",
   * "HIV infection" and "disease HIV" beneath it; 27,758 of its terms are numbered this way, and
   * DDSS and DRON have 667,569 each. Showing the author 6188 is showing them nothing.
   */
  private static isCode(label: string): boolean {
    return label.length > 0 && !/\p{L}/u.test(label);
  }

  /** Precomputed split for `"matched label"` badge across all collapsed class rows. */
  protected readonly matchedLabelAround = computed(() => this.around('results.matched', 'label'));

  private readonly trimmedText = computed(() => this.text().trim());
  private readonly foldedQuery = computed(() => searchKey(this.trimmedText()));

  /** Terms, collapsed by label, in the order the server ranked them. */
  protected readonly labelGroups = computed<readonly LabelGroup[]>(() => {
    const hits = this.classHits().filter(isClassHit);
    // Each group is made with its first member, so none is empty.
    const groups = new Map<string, [ClassHit, ...ClassHit[]]>();
    for (const hit of hits) {
      const key = searchKey(hit.termLabel);
      const group = groups.get(key);
      if (group) {
        group.push(hit);
      } else {
        groups.set(key, [hit]);
      }
    }
    return [...groups.values()].map((members) => {
      const first = members[0];
      // A code is not a name. When the ontology gave one, lead with the name that actually matched
      // and keep the code beside it, so the row says what the author searched for.
      const matched = first.matchedLabels?.[0];
      const coded = CedarEmbeddableTermPicker.isCode(first.termLabel) && matched !== undefined;
      return {
        key: coded ? `${matched.label}\u0000${first.termLabel}` : first.termLabel,
        label: coded ? matched.label : first.termLabel,
        code: coded ? first.termLabel : undefined,
        language: coded ? languageTag(matched.language) : undefined,
        hits: members,
      };
    });
  });

  /**
   * Branches, folded by label.
   *
   * The same fold the terms tab uses, for the same reason and then one more. A common label repeats
   * across ontologies — a hundred of them name melanoma — and it repeats *within* one, because a
   * thesaurus can materialise a concept once per position in its hierarchy: RH-MESH does that 11,528
   * times, and its four "melanoma" branches include two that agree on parent and on descendant count
   * and so cannot be told apart at all. One row per label, opening onto the ontologies and the
   * positions each gives it.
   */
  protected readonly branchGroups = computed<readonly BranchGroup[]>(() => {
    const groups = new Map<string, [BranchHit, ...BranchHit[]]>();
    for (const hit of this.branchHits().filter(isBranchHit)) {
      const key = searchKey(hit.termBaseLabel);
      const group = groups.get(key);
      if (group) {
        group.push(hit);
      } else {
        groups.set(key, [hit]);
      }
    }
    const result: BranchGroup[] = [];
    for (const hits of groups.values()) {
      const ontologiesSeen = new Set<string>();
      for (const hit of hits) ontologiesSeen.add(sourceKey(hit));
      result.push({
        label: hits[0].termBaseLabel,
        ontologyCount: ontologiesSeen.size,
        hits,
      });
    }
    return result;
  });
  protected readonly ontologies = computed(() => this.ontologyHits().filter(isOntologyHit));
  protected readonly properties = computed(() =>
    this.propertyHits().filter((hit): hit is PropertyHit => hit.type === 'property'),
  );
  protected readonly propertyGroups = computed(() => {
    const groups = new Map<string, [PropertyHit, ...PropertyHit[]]>();
    for (const hit of this.properties()) {
      const key = searchKey(hit.termLabel);
      const group = groups.get(key);
      if (group) group.push(hit);
      else groups.set(key, [hit]);
    }
    return [...groups.values()].map((hits) => ({ label: hits[0].termLabel, hits }));
  });

  protected readonly valueSets = computed(() => this.valueSetHits().filter(isValueSetHit));

  /** Precomputed view-models for ontology result rows, unaffected by marking/selection/history toggles. */
  protected readonly ontologyRows = computed<readonly OntologyVM[]>(() => {
    const q = this.trimmedText();
    const fq = this.foldedQuery();
    const noTermsMatch = this.localizer.t('results.noTermsMatch');
    return this.ontologies().map((hit) => {
      const source = this.sourceOf(hit);
      const name = source?.sourceName ?? hit.sourceAcronym;
      const authority = providerLabel(source?.authorityLabel ?? source?.authority ?? '');
      return {
        hit,
        key: this.keyOf(hit),
        sourceKey: sourceKey(hit),
        line: CedarEmbeddableTermPicker.line([name, hit.sourceAcronym], [authority]),
        nameParts: splitMatch(name, q, fq),
        acronymParts: splitMatch(hit.sourceAcronym, q, fq),
        authority,
        countText:
          hit.matchCount === undefined
            ? ''
            : hit.matchCount === 0
              ? noTermsMatch
              : this.localizer.plural('counts.matchingTerms', hit.matchCount),
      };
    });
  });

  /** Precomputed view-models for value-set result rows, unaffected by marking/selection/history toggles. */
  protected readonly valueSetRows = computed<readonly ValueSetVM[]>(() => {
    this.localizer.language();
    return this.valueSets().map((hit) => {
      const fullName = valueSetName(hit);
      const source = this.sourceOf(hit);
      const authority = providerLabel(source?.authorityLabel ?? source?.authority ?? '');
      const matched = this.labelsOf(hit.matchedTerms);
      return {
        hit,
        key: this.keyOf(hit),
        line: CedarEmbeddableTermPicker.line([fullName, hit.sourceAcronym], [authority, matched]),
        shortName: elideText(fullName, 96, 28),
        fullName,
        authority,
        matched,
        valuesText: this.localizer.plural('counts.values', hit.termCount),
      };
    });
  });

  /** Sources the search could not read, which have to be shown or their absence reads as no matches. */
  protected readonly unavailable = computed<readonly SourceBlock[]>(() =>
    this.sourcesList().filter((source) => source.served === 'unavailable'),
  );

  /**
   * The release a source's tree is browsed at. A field's fixed release applies to browsing as well as
   * search, and where the field pins the source at several, the tree on screen is at the one its term
   * was found in.
   */
  private hierarchyVersion(acronym: string): string | undefined {
    if (isUnversioned(this.hierarchySystem(acronym))) return undefined;
    const several = this.severalReleases().get(acronym);
    if (several) {
      const marked = this.marked();
      return marked?.sourceAcronym === acronym ? this.releaseOf(this.treeFocus(marked)) : several[0];
    }
    const fixed = this.effectiveSources().find((source) => source.sourceAcronym === acronym)?.version;
    return fixed && fixed !== 'latest' ? fixed.id : this.pinned().get(acronym)?.id;
  }

  /**
   * The release a term's tree and its check are read at.
   *
   * Its source's, except where the field pins that source at several releases. Reading such a term
   * at the first of them refused every term only a later one holds. There the term is read at the
   * first release that holds it, or failing that at the first not yet known to lack it, which is the
   * one a read is under way or due at. A term other than the marked row's tries the release the tree
   * on screen is at first, so a term picked from that tree stays in it.
   */
  private releaseOf(hit: Hit): string | undefined {
    if (isUnversioned(hit.sourceSystem)) return undefined;
    const several = this.severalReleases().get(hit.sourceAcronym);
    if (several === undefined) return this.hierarchyVersion(hit.sourceAcronym);
    const marked = this.marked();
    const order =
      marked !== null && marked.sourceAcronym === hit.sourceAcronym && this.keyOf(marked) !== this.keyOf(hit)
        ? [...new Set([this.releaseOf(marked), ...several])]
        : several;
    const held = (release: string | undefined) => this.hierarchies().get(this.heldKey(hit, release))?.kind;
    return (
      order.find((release) => held(release) === 'found') ??
      order.find((release) => held(release) !== 'absent') ??
      order[0]
    );
  }

  /** The key a term's tree, or the check of a value set, is held under at a release. */
  private heldKey(hit: Hit, release: string | undefined): string {
    return `${this.subjectKey(hit)}\u0000${release ?? ''}`;
  }

  /** Identifies what a result is about. A term and the branch under it are one subject, with one hierarchy. */
  private subjectKey(hit: Hit): string {
    return hit.type === 'class' || hit.type === 'branch'
      ? JSON.stringify(['term', sourceKey(hit), this.termIriOf(hit)])
      : this.keyOf(hit);
  }

  /** A page of results, from within the field's constraints where the host gave them. */
  private ask(query: SearchQuery, signal?: AbortSignal): Promise<SearchResponse> {
    const scope = this.fieldScope();
    return scope ? this.client.searchWithin(query, scope, signal) : this.client.search(query, signal);
  }

  private sourceSelectors(): readonly SourceSelector[] | undefined {
    if (this.effectiveSources().length) return this.effectiveSources();
    const narrowed = this.narrowedTo();
    return narrowed.length === 0 ? undefined : narrowed.map(selectorOf);
  }

  /**
   * Adds an ontology to the panel's choice, or takes it out. Nothing is searched until Apply, so a
   * run of clicks is one question rather than one per click.
   *
   * Held as the system and acronym together: a request that named the acronym alone asked for
   * BioPortal's ontology of that name, whichever system the ticked one came from.
   */
  protected toggleCandidate(candidate: SourceRef): void {
    const key = sourceKey(candidate);
    const chosen = { sourceSystem: systemOf(candidate.sourceSystem), sourceAcronym: candidate.sourceAcronym };
    // Snapshot each displayed position at the click. A later filter, sort or page can
    // change the list before Apply. Cancelled and removed choices never leave the picker.
    this.draftPositions.delete(key);
    // A–Z is local and can sort either server order without a new response.
    const currentList =
      this.rankedForText() ||
      (this.narrowingOrder() === 'alpha' && this.candidatesFor() === this.candidateKey('relevance'));
    if (this.showTermRanking() && !this.drafted().has(key) && !this.disableSelectionTelemetry() && currentList) {
      const rows = this.visibleCandidates();
      const rank = rows.findIndex((row) => sourceKey(row) === key);
      if (rank >= 0) {
        this.draftPositions.set(key, {
          query: trimmedQuery(this.text()),
          sessionId: this.telemetrySessionId(),
          rank,
          size: rows.length,
          restricted: !!this.narrowingFilter().trim() || this.narrowingOrder() === 'alpha',
          authority: this.candidateSources().get(key)?.authority ?? this.sourceOf(candidate)?.authority,
        });
      }
    }
    this.narrowingDraft.update((current) =>
      this.drafted().has(key) ? current.filter((source) => sourceKey(source) !== key) : [...current, chosen],
    );
  }

  protected isDrafted(candidate: SourceRef): boolean {
    return this.drafted().has(sourceKey(candidate));
  }

  /** What the narrowing list tracks a row by, which is the source it offers. */
  protected sourceKeyOf(source: SourceRef): string {
    return sourceKey(source);
  }

  /** The panel's Clear all: empties the choice, which Apply then makes the filter. */
  protected clearDraft(): void {
    this.draftPositions.clear();
    this.narrowingDraft.set([]);
  }

  /** Makes the panel's choice the filter. A changed filter is a new question, which re-runs the search. */
  protected applyNarrowing(): void {
    const chosen = this.narrowingDraft();
    const current = this.narrowedTo();
    const differs = (source: SourceRef, i: number) => {
      const held = current[i];
      return held === undefined || sourceKey(source) !== sourceKey(held);
    };
    if (chosen.length !== current.length || chosen.some(differs)) {
      const priorKeys = new Set(current.map(sourceKey));
      const added = chosen.filter((source) => !priorKeys.has(sourceKey(source)));
      if (added.length > 0) {
        this.recordNarrowingSelections(added, current.length > 0);
      }
      this.narrowedTo.set(chosen);
    }
    this.closeNarrowing();
  }

  /**
   * The chip's clearing segment: searches every ontology again, at once.
   *
   * The segment removes itself, so focus moves to the chip beside it, which is the nearest control
   * that remains. Left where it was, focus fell to the page and a keyboard author started again
   * from its top.
   */
  protected clearNarrowing(): void {
    this.closeNarrowing(false);
    this.narrowedTo.set([]);
    this.narrowingChip()?.nativeElement.querySelector('button')?.focus();
  }

  /**
   * Opens the narrowing panel, or closes it, fetching the ontologies ranked by how much of the query
   * they hold.
   *
   * A different order from the ontologies tab, because it answers a different question. That tab
   * leads with a vocabulary named after the query — right for "is there an ontology about this",
   * wrong for "where are the terms". For melanoma the tab leads with MELO, aptly named and holding
   * 38 terms, while the useful thing to narrow to is NCIT with 950.
   *
   * The panel floats over the results rather than taking a place above them, so opening it, typing
   * in its finder and closing it again move nothing under it. It opens on the filter as it stands,
   * and what is clicked inside is a draft until Apply.
   */
  protected async openNarrowing(): Promise<void> {
    if (this.choosingNarrowing()) {
      this.closeNarrowing();
      return;
    }
    this.narrowingDraft.set(this.narrowedTo());
    this.narrowingFilter.set('');
    this.choosingNarrowing.set(true);
    clearTimeout(this.narrowingTimer);
    this.narrowingTimer = setTimeout(() => this.showNarrowing());
    if (this.candidatesFor() === this.candidateKey()) {
      return;
    }
    // Ranked for other text, so not worth showing even for the moment the new ranking takes.
    this.candidates.set([]);
    this.candidateSources.set(new Map());
    this.candidatesFor.set(null);
    this.candidatesError.set(null);
    await this.loadCandidates();
  }

  /** Closes the panel without applying its choice, and returns focus to the chip unless a click elsewhere took it. */
  protected closeNarrowing(restoreFocus = true): void {
    clearTimeout(this.narrowingTimer);
    if (!this.choosingNarrowing()) return;
    this.draftPositions.clear();
    this.choosingNarrowing.set(false);
    this.stopFollowingScrolls();
    if (restoreFocus) this.narrowingChip()?.nativeElement.querySelector('button')?.focus();
  }

  /**
   * Shows the panel in the top layer, beside its chip, and moves focus into it.
   *
   * The top layer, because the panel has to escape two clips: the host's dialog scrolls, and the
   * picker's own inline-size containment would otherwise hold a fixed-position panel inside it.
   */
  private showNarrowing(): void {
    if (!this.state.active || !this.choosingNarrowing()) return;
    const popover = this.narrowingPopover()?.nativeElement;
    if (!popover || !popover.isConnected) return;
    if (typeof popover.showPopover === 'function' && !popover.matches(':popover-open')) popover.showPopover();
    this.placeNarrowing();
    this.followScrolls(popover);
    popover.querySelector<HTMLElement>('input')?.focus();
  }

  private readonly placeOnScroll = (): void => this.placeNarrowing();

  /** The document and every shadow root around the panel, each of which is listened to for scrolls. */
  private scrollRoots: readonly (Document | ShadowRoot)[] = [];

  /**
   * Places the panel again whenever anything that holds its chip scrolls.
   *
   * Each enclosing root is listened to in its own right. With a listener on the document alone, the
   * panel stayed where the chip had been.
   */
  private followScrolls(from: Node): void {
    this.stopFollowingScrolls();
    const roots = scrollRootsAround(from);
    for (const root of roots) root.addEventListener('scroll', this.placeOnScroll, { capture: true, passive: true });
    this.scrollRoots = roots;
  }

  private stopFollowingScrolls(): void {
    for (const root of this.scrollRoots) root.removeEventListener('scroll', this.placeOnScroll, true);
    this.scrollRoots = [];
  }

  /**
   * Hangs the panel under its chip, or stands it on the chip where more room is above than below,
   * and tells it how much room that side has.
   *
   * A zoomed window can leave under the chip less room than the panel's finder, one row and its
   * buttons need, with most of the window above it. The panel opened above keeps its foot at the
   * chip, so a list that arrives later grows upwards.
   *
   * Again on a resize and on any scroll around the chip, within the picker or outside it, since the
   * chip moves with what scrolls and the panel, in the top layer, does not.
   */
  @HostListener('window:resize')
  protected placeNarrowing(): void {
    const popover = this.narrowingPopover()?.nativeElement;
    const chip = this.narrowingChip()?.nativeElement;
    if (!popover || !chip) return;
    const anchor = chip.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(popover).getPropertyValue('--cedar-space-2')) || 8;
    const frame = this.narrowingFrame(chip, anchor);
    const maxWidth = Math.max(0, frame.right - frame.left - 2 * gap);
    popover.style.setProperty('--_cetp-popover-max-width', `${maxWidth}px`);
    const width = Math.min(popover.offsetWidth, maxWidth);
    const left = Math.max(frame.left + gap, Math.min(anchor.left, frame.right - width - gap));
    // Each side's room runs from the gap beside the chip to the gap at the frame's edge.
    const below = frame.bottom - anchor.bottom - 2 * gap;
    const above = anchor.top - frame.top - 2 * gap;
    if (above > below) {
      popover.style.removeProperty('--_cetp-popover-top');
      popover.style.setProperty('--_cetp-popover-bottom', `${window.innerHeight - anchor.top + gap}px`);
    } else {
      popover.style.removeProperty('--_cetp-popover-bottom');
      popover.style.setProperty('--_cetp-popover-top', `${anchor.bottom + gap}px`);
    }
    popover.style.setProperty('--_cetp-popover-left', `${left}px`);
    popover.style.setProperty('--_cetp-popover-available', `${Math.max(0, above > below ? above : below)}px`);
  }

  /**
   * The part of the window the panel may cover: what the boxes around the picker show of it, down to
   * its Cancel and Done. The panel is in the top layer, which nothing clips, so in a dialog it ran
   * past the dialog's edge and over both buttons.
   *
   * The whole window where that leaves the panel too little to work in, as in a host that keeps the
   * picker in a short scrolling box.
   */
  private narrowingFrame(
    chip: HTMLElement,
    anchor: DOMRect,
  ): { top: number; bottom: number; left: number; right: number } {
    const page = { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth };
    const frame = { ...page };
    let node: Node | null = chip;
    while (node) {
      if (node instanceof HTMLElement && node !== chip && getComputedStyle(node).overflowY !== 'visible') {
        const box = node.getBoundingClientRect();
        frame.top = Math.max(frame.top, box.top);
        frame.bottom = Math.min(frame.bottom, box.bottom);
        frame.left = Math.max(frame.left, box.left);
        frame.right = Math.min(frame.right, box.right);
      }
      node = node instanceof ShadowRoot ? node.host : node.parentNode;
    }
    const actions = this.host.nativeElement.shadowRoot?.querySelector('footer.actions')?.getBoundingClientRect();
    if (actions && actions.top > anchor.bottom) frame.bottom = Math.min(frame.bottom, actions.top);
    const room = Math.max(frame.bottom - anchor.bottom, anchor.top - frame.top);
    return room < NARROWING_ROOM ? page : frame;
  }

  /** Escape closes the panel and nothing else, and Tab stays inside it, as Workspace's filters do. */
  protected onNarrowingKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      this.closeNarrowing();
      return;
    }
    if (event.key !== 'Tab') return;
    const popover = event.currentTarget as HTMLElement;
    const controls = [...popover.querySelectorAll<HTMLElement>('input, button:not(:disabled)')];
    const first = controls[0];
    const last = controls[controls.length - 1];
    const active = this.host.nativeElement.shadowRoot?.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  /** A click anywhere but the panel and its chip closes the panel, as it does in Workspace. */
  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (!this.choosingNarrowing()) return;
    const path = event.composedPath();
    const popover = this.narrowingPopover()?.nativeElement;
    const chip = this.narrowingChip()?.nativeElement;
    if ((popover && path.includes(popover)) || (chip && path.includes(chip))) return;
    this.closeNarrowing(false);
  }

  /** Whether the query is long enough for the narrowing panel to rank ontologies against. */
  protected rankable(): boolean {
    const query = trimmedQuery(this.text());
    return query.length > 0 && !hasFewerGraphemes(query, MIN_RANKING_QUERY);
  }

  /** What the narrowing panel calls an ontology, from the ranking that offered it. */
  protected candidateName(candidate: SourceRef): string {
    const name = this.candidateSources().get(sourceKey(candidate))?.sourceName ?? this.sourceOf(candidate)?.sourceName;
    return name === undefined || name === candidate.sourceAcronym ? '' : name;
  }

  private async findOntologyNames(query: string, controller: AbortController): Promise<void> {
    const current = () => !controller.signal.aborted && this.choosingNarrowing() && this.finderQuery() === query;
    try {
      const page = await fetchOntologyPages(this.client, query, 'relevance', controller.signal, current);
      if (!page || !current()) return;
      // The ontology endpoint also returns vocabularies containing a matching term.
      // Here only the displayed name or acronym is relevant.
      const { matches, names } = rankOntologyNameMatches(query, page.found, page.named, this.sourceNames());
      this.sourceNames.set(names);
      this.nameMatches.set(matches);
    } catch (failure: unknown) {
      if (current()) this.nameLookupError.set(messageOf(failure, phrase('errors.searchFailed')));
    } finally {
      if (current()) this.findingNames.set(false);
    }
  }

  /**
   * The ontologies the current query reaches, for the narrowing panel to offer.
   *
   * Its own method because two things need it: opening the panel, and a search finishing while the
   * panel is already open. The candidates rank against the text, so new text makes them stale; an
   * open panel keeps the rows it has until the new ones arrive, because emptying it first had an
   * author watch it collapse to one line and say no ontology held a match, in the middle of a search.
   */
  private async loadCandidates(): Promise<void> {
    const query = trimmedQuery(this.text());
    const key = this.candidateKey();
    if (!this.rankable()) {
      this.candidates.set([]);
      this.candidatesFor.set(key);
      return;
    }
    // Every ontology the query reaches, not the first page of them: the list is filtered in the
    // panel, and a filter over the first page could not find the ontology ranked just past it. The
    // server serves at most 200 a page, so this asks for pages until the list is complete — three
    // requests for a query reaching 448 — and an ontology hit is an acronym and two counts.
    this.candidatesInFlight?.abort();
    const controller = new AbortController();
    this.candidatesInFlight = controller;
    const operation = this.state.begin('candidates', () => this.question());
    const signal = controller.signal;
    const ticket = ++this.candidateTicket;
    this.rankingFor = key;
    this.candidatesError.set(null);
    this.loadingCandidates.set(true);
    let page;
    try {
      page = await fetchOntologyPages(
        this.client,
        query,
        this.narrowingServerOrder(),
        signal,
        () => operation.current() && !signal.aborted && !this.stale(query),
      );
    } catch (failure: unknown) {
      // An aborted fetch died with its query; run() refills the panel for the new one. Anything
      // else is a real failure the author should see instead of a panel that quietly stays empty.
      if (!operation.current() || signal?.aborted || this.stale(query)) {
        return;
      }
      controller.abort();
      operation.fail();
      const message = messageOf(failure, phrase('errors.searchFailed'));
      this.candidatesError.set(message);
      this.error.set(message);
      return;
    } finally {
      // A later load owns the flag once it has started; this one only clears its own.
      if (ticket === this.candidateTicket) {
        this.loadingCandidates.set(false);
        this.rankingFor = null;
      }
    }
    if (!page || !operation.current() || signal.aborted || this.stale(query)) return;
    const { found, named } = page;
    operation.finish();
    // Merged once the ranking is whole rather than a page at a time: each merge replaced the answer,
    // and with it every reading of the results drawn from it.
    this.response.update((current) =>
      current === null ? current : { ...current, sources: mergeSources(current.sources, [...named.values()]) },
    );
    // The names travel with the ranking: the search envelope is replaced by the next answer, and
    // a narrowed answer names only the ontologies it was narrowed to.
    this.candidateSources.set(named);
    this.candidates.set(found);
    this.candidatesFor.set(key);
  }

  protected pageOf(kind: SearchKind): number {
    return this.pages()[kind] ?? 1;
  }

  /** Whether every match this tab has is already on screen. */
  protected isExhausted(kind: SearchKind): boolean {
    return this.exhausted()[kind] === true;
  }

  /**
   * Whether a page is the last of its list: the server sent fewer entries than a page holds.
   *
   * Counted as the server sent them, not as they remain. A page that lost an unusable term on the
   * way in is still a full page, and ending the list there cut off every page after it.
   */
  private static endsList(results: TypeResults | undefined): boolean {
    const pageSize = results?.pageSize ?? PAGE_SIZE;
    return (results?.receivedCount ?? results?.collection.length ?? 0) < pageSize;
  }

  /** Switches tabs, and fills the new one if its first page does not reach the bottom of the box. */
  protected showTab(kind: SearchKind): void {
    this.activeTab.set(kind);
    this.topUp(kind);
  }

  /**
   * Moves focus along the tab strip without showing the tab it reaches, which Enter or Space does.
   *
   * The left and right arrows wrap at either end, and Home and End go to the first and last tab.
   */
  protected onTabKeydown(event: KeyboardEvent): void {
    const tab = event.currentTarget as HTMLElement;
    const tabs = [...(tab.parentElement?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
    const current = tabs.indexOf(tab);
    const targets: Record<string, number> = {
      ArrowLeft: (current - 1 + tabs.length) % tabs.length,
      ArrowRight: (current + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    const target = targets[event.key];
    if (target === undefined) return;
    event.preventDefault();
    tabs[target]?.focus();
  }

  /**
   * Asks for the next page when the list is scrolled near its end.
   *
   * The threshold is a screenful rather than the last pixel, so the rows arrive before an author
   * reaches the gap they would otherwise fill.
   */
  protected onScroll(event: Event): void {
    const list = event.target as HTMLElement;
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight;
    if (remaining < list.clientHeight) {
      void this.loadMore(this.activeTab(), true);
    }
  }

  /**
   * Fetches on until the list is long enough to scroll.
   *
   * Scrolling is what asks for more, so a page that does not fill the box leaves an author with no
   * way to ask: a tab whose first page is short of a screenful would end there while the tab badge
   * counted thousands. Bounded by the same short-page test that ends the list.
   *
   * Only for the tab on screen. The box is measured, and it holds the tab shown: filling a tab the
   * author has left measured a box its pages never reach, and fetched that tab to its end.
   */
  private topUp(kind: SearchKind): void {
    clearTimeout(this.topUpTimer);
    if (!this.state.active || kind !== this.activeTab() || this.isExhausted(kind)) return;
    this.topUpTimer = setTimeout(() => {
      if (!this.state.active || kind !== this.activeTab()) return;
      const list = this.list()?.nativeElement;
      // A box of no height is one that has not been laid out — a test environment, or a picker in a
      // hidden container. There is nothing to fill, and treating it as unfilled fetches for ever.
      if (list && list.clientHeight > 0 && list.scrollHeight <= list.clientHeight && !this.isExhausted(kind)) {
        void this.loadMore(kind);
      }
    });
  }

  /**
   * Appends the next page of one tab.
   *
   * A page rather than everything, because a common query matches ten thousand distinct labels and
   * an author reads the first twenty. The end is a short page, not a count: `totalCount` stops at
   * the cap and cannot say where the list runs out.
   *
   * `asked` is whether the author's scrolling asked for it. Only then is the reading said aloud: a
   * page fetched to fill a short list follows every answer, and saying so would follow every answer
   * with chatter. The list's end is said however it was reached.
   */
  protected async loadMore(kind: SearchKind, asked = false): Promise<void> {
    const current = this.response();
    const query = trimmedQuery(this.text());
    if (
      !current ||
      !this.answerIsCurrent() ||
      current.errors?.[kind] ||
      query.length === 0 ||
      this.searching() ||
      this.isExhausted(kind)
    ) {
      return;
    }
    const operation = this.state.begin('page', () => this.question());
    const page = this.pageOf(kind) + 1;
    if (this.loadMoreError()?.kind === kind) {
      this.loadMoreError.set(null);
      this.error.set(null);
    }
    this.searching.set(true);
    this.appendingTo.set(kind);
    if (asked) this.announcement.set([passage(this.localizer.t('status.readingMore'))]);
    const signal = this.alongside();
    let failed = false;
    try {
      const next = await this.ask(
        {
          query,
          types: [kind],
          page,
          pageSize: PAGE_SIZE,
          sources: this.sourceSelectors(),
        },
        signal,
      );
      if (!operation.current() || signal?.aborted || this.stale(query)) {
        return;
      }
      const results = next.results[kind];
      const arrived = results?.collection ?? [];
      const ended = CedarEmbeddableTermPicker.endsList(results);
      if (ended) {
        this.exhausted.update((done) => ({ ...done, [kind]: true }));
      }
      if (!results) {
        return;
      }
      if (arrived.length === 0) {
        if (!ended) this.pages.update((pages) => ({ ...pages, [kind]: page }));
        return;
      }
      const live = this.response();
      if (!live) {
        return;
      }
      this.pages.update((pages) => ({ ...pages, [kind]: page }));
      const held = live.results[kind];
      const existing = held?.collection ?? CedarEmbeddableTermPicker.EMPTY_HITS;
      const cachedSeen = this.pageSeenKeys[kind];
      let seen: Set<string>;
      if (cachedSeen !== undefined && cachedSeen.source === existing) {
        seen = cachedSeen.keys;
      } else {
        seen = new Set<string>();
        for (const hit of existing) seen.add(this.keyOf(hit));
      }
      // Drop items already seen on earlier pages without collapsing multiple placements on this page.
      const fresh: Hit[] = [];
      for (const hit of arrived) {
        if (!seen.has(this.keyOf(hit))) {
          fresh.push(hit);
        }
      }
      for (const hit of fresh) seen.add(this.keyOf(hit));
      // A full page with nothing new on it ends the list too, as it ends the narrowing panel's
      // ranking. A server that ignores the page asked for repeats one page, and filling the box
      // would otherwise ask it for the next one without end.
      if (fresh.length === 0) this.exhausted.update((done) => ({ ...done, [kind]: true }));
      const combined = fresh.length === 0 ? existing : [...existing, ...fresh];
      this.pageSeenKeys[kind] = { source: combined, keys: seen };
      // A later page names ontologies the first did not, and a row reads its source from the
      // envelope, so the blocks accumulate rather than being replaced. So do the hits: the list is
      // one list an author scrolls, not a page that replaces the page before it.
      this.response.set({
        ...live,
        sources: mergeSources(live.sources, next.sources, this.sourceIndex().bySource),
        results: {
          ...live.results,
          [kind]: { ...results, collection: combined },
        },
      });
    } catch (failure: unknown) {
      // An aborted page died with its query, and its rejection is not this query's error.
      if (!operation.current() || signal?.aborted) {
        return;
      }
      failed = true;
      const message = messageOf(failure, phrase('errors.searchFailed'));
      this.loadMoreError.set({ kind, message });
      this.error.set(message);
    } finally {
      if (operation.current() && !signal?.aborted) this.appendingTo.set(null);
      // The superseding search set `searching` for its own query and owns it now; clearing it here
      // would blank the indicator in the middle of that search.
      if (operation.current() && !signal?.aborted) {
        if (failed) operation.fail();
        else operation.finish();
        this.searching.set(false);
        if (this.isExhausted(kind) && this.pageOf(kind) > 1 && kind === this.activeTab()) {
          this.announcement.set([passage(this.localizer.t('status.noMore'))]);
        } else if (asked && !failed) {
          this.announcement.set([]);
        }
        // Not after a failure. The box is as short as it was, so filling it would ask for the page
        // that just failed, at once and for as long as it went on failing. Scrolling asks again.
        // The tab on screen rather than this one: an author who switched while the page was read
        // has a tab whose own filling waited for it.
        if (!failed) this.topUp(this.activeTab());
      }
    }
  }

  protected sourceOf(source: SourceRef): SourceBlock | undefined {
    return this.sourceIndex().bySource.get(sourceKey(source));
  }

  /**
   * A source the server addresses by acronym alone: a source's releases and the trees read at them
   * are asked for by acronym, so whatever holds one of those has only the acronym to go on.
   */
  private sourceByAcronym(acronym: string): SourceBlock | undefined {
    return this.sourceIndex().byAcronym.get(acronym);
  }

  /** The source a constraint of the field names, as its chip states it. */
  protected scopeSource(c: ControlledTermConfig): string {
    return definedByTheList(c) ? this.listSource(constraintUri(c)) : constraintAcronym(c);
  }

  private listSource(termIri: string): string {
    return answerRegistry(termIri) ?? this.localizer.t('common.definedInList');
  }

  /**
   * The source of a term the field's own list defines, or null for a term from a vocabulary. The
   * field's constraint decides, since a hit of either kind can carry the acronym `LOCAL`.
   */
  protected listSourceOf(hit: Hit): string | null {
    if (hit.type !== 'class') return null;
    const listed = this.fieldScope()?.constraints.some(
      (c) => definedByTheList(c) && constraintUri(c) === hit.termIri && constraintAcronym(c) === hit.sourceAcronym,
    );
    return listed ? this.listSource(hit.termIri) : null;
  }

  protected sourceName(source: SourceRef): string {
    return this.recordedName(source) ?? source.sourceAcronym;
  }

  /** The name an answer gives a source. A property states its own, since its search returns no sources. */
  private recordedName(source: SourceRef | PropertyHit): string | undefined {
    return this.sourceOf(source)?.sourceName ?? ('sourceName' in source ? source.sourceName : undefined);
  }

  /**
   * The repository a row's release was ingested from, named for a reader.
   *
   * An author choosing between vocabularies wants to know whose copy they are constraining to, and
   * the rows said nothing about it. Only the well-known repositories get a name; anything else is
   * shown as the catalog recorded it rather than guessed at, and a direct download says so.
   */
  protected authorityOf(ref: SourceRef): string {
    const source = this.sourceOf(ref);
    return providerLabel(source?.authorityLabel ?? source?.authority ?? '');
  }

  /**
   * The accessible name of a property row's button: the property in its source, then the words the
   * row shows.
   *
   * The row shows the source and the kind of property, and the property's label is on the group
   * above it, so the name carries both. The row's line stands in it unbroken and as shown, so speech
   * input reaches the row by what it says.
   */
  protected propertyRowName(hit: PropertyHit): string {
    const property = this.localizer.t('results.propertyIn', { label: hit.termLabel, source: this.propertyLine(hit) });
    return `${property}, ${this.localizer.t(`results.propertyKind.${hit.propertyKind}`)}`;
  }

  /** The name only when it says more than the acronym, so a row never reads "BERO BERO". */
  protected sourceNameIfDistinct(source: SourceRef): string {
    const acronym = source.sourceAcronym;
    const name = this.recordedName(source);
    return name === undefined || name === acronym ? '' : name;
  }

  /** The selection's source as the bar states it: its name with the acronym after it, or the acronym alone. */
  protected sourceLine(source: SourceRef): string {
    const acronym = source.sourceAcronym;
    const name = this.sourceNameIfDistinct(source);
    return name === '' ? acronym : `${name} (${acronym})`;
  }

  /**
   * A property row's line in full, for its title: the acronym, the source's name where it says more
   * than the acronym, and whose copy it is. The row is one line, and each part can give way to an
   * ellipsis.
   */
  protected propertyLine(hit: PropertyHit): string {
    return CedarEmbeddableTermPicker.line([hit.sourceAcronym], [this.sourceNameIfDistinct(hit), this.authorityOf(hit)]);
  }

  /**
   * A row's words as the row sets them out: the leading words apart by spaces, then each later part
   * after a "·". An empty part is left out, as the row leaves it out.
   */
  private static line(lead: readonly string[], parts: readonly string[]): string {
    return [lead.filter((part) => part !== '').join(' '), ...parts].filter((part) => part !== '').join(' · ');
  }

  private readonly fieldScopeReleases = computed<ReadonlyMap<
    string,
    VersionInfo | undefined | typeof CedarEmbeddableTermPicker.AMBIGUOUS_RELEASE
  > | null>(() => {
    const scope = this.fieldScope();
    if (scope === null) return null;
    const map = new Map<string, VersionInfo | undefined | typeof CedarEmbeddableTermPicker.AMBIGUOUS_RELEASE>();
    for (const c of scope.constraints) {
      const acronym = servedAcronym(constraintAcronym(c));
      // An answer its own list defines has no release, so its row names none.
      if (!acronym || definedByTheList(c)) continue;
      if (!map.has(acronym)) {
        map.set(acronym, c.version);
      } else {
        const prev = map.get(acronym);
        if (prev !== CedarEmbeddableTermPicker.AMBIGUOUS_RELEASE && (prev?.id ?? null) !== (c.version?.id ?? null)) {
          map.set(acronym, CedarEmbeddableTermPicker.AMBIGUOUS_RELEASE);
        }
      }
    }
    return map;
  });

  /** What the row shows: the version stepped to, else the one that answered. */
  protected versionOf(acronym: string): string {
    const pinned = this.pinned().get(acronym);
    const scopeReleases = this.fieldScopeReleases();
    if (pinned !== undefined || scopeReleases === null) {
      return this.nameOf(pinned ?? this.sourceByAcronym(acronym)?.version);
    }
    // A search within a field's constraints says nothing about releases, so a row names the one its
    // source's constraints pin. Where they pin two, a term found there cannot be said to come from
    // either, and the row names none rather than calling it latest.
    if (!scopeReleases.has(acronym)) return '';
    const release = scopeReleases.get(acronym);
    return release === CedarEmbeddableTermPicker.AMBIGUOUS_RELEASE ? '' : this.nameOf(release);
  }

  /**
   * A version named the way an author recognises it.
   *
   * Never the content hash. The hash is what makes a pin reproducible and is meaningless to read;
   * the declared version and the release date are what identify a release to a person.
   *
   * Shown as the ontology declares it, with nothing prepended. A synthesised `v` reads as part of
   * the version and is wrong about it as often as not: the catalog holds `V2`, `v1.0.0`, `2026-07-06`
   * and `latest`, which a prefix turns into `vV2`, `vv1.0.0` and `vlatest`.
   *
   * Declared, and therefore arbitrary: `owl:versionInfo` is free text, and some ontologies put a
   * changelog in it. Of the 998 snapshots that declare a version, 915 are 20 characters or fewer,
   * and the longest is 782 characters of prose with newlines and a table of HTML. The row bounds
   * the version column with CSS ellipsis (`max-width: 24ch`) and carries the whole string in its
   * title, so a version that is prose costs a hover rather than the layout.
   */
  private nameOf(version: VersionInfo | undefined): string {
    if (version === undefined) {
      return this.localizer.t('common.latest');
    }
    // A snapshot with neither a declared version nor an effective date is a release the source
    // never named — 67 of the 448 ontologies a query for "disease" reaches. Nothing, rather than a
    // word saying so: "unversioned" filled the column on every one of those rows with the absence
    // of a fact, where a blank says the same and reads as blank. Calling it "latest" would be
    // worse still, saying a release was unpinned when the row is reading a particular one; the
    // history panel is where its hash identifies it.
    return version.declaredVersion ?? version.effectiveDate ?? '';
  }

  protected isPinned(acronym: string): boolean {
    return this.pinned().has(acronym);
  }

  private historyKey(acronym: string, system?: string): string {
    const provider = systemOf(system);
    return provider === DEFAULT_SOURCE_SYSTEM ? acronym : `${provider}\u0000${acronym}`;
  }

  /**
   * Reads a source's releases, newest first, fetched once per ontology rather than with every
   * search. Returns null where a newer question superseded the read. An answer with no releases is
   * not kept, so opening the history again asks again.
   */
  private async loadHistory(acronym: string, system?: string): Promise<readonly VersionInfo[] | null> {
    const key = this.historyKey(acronym, system);
    const held = this.histories().get(key);
    if (held) {
      return held;
    }
    const operation = this.state.begin(`history:${key}`, () => this.question());
    const provider = systemOf(system);
    const sourceSelector: SourceSelector =
      provider === DEFAULT_SOURCE_SYSTEM
        ? { sourceAcronym: acronym }
        : { sourceAcronym: acronym, sourceSystem: provider };
    let response: SearchResponse;
    try {
      response = await this.client.search(
        {
          query: this.text().trim(),
          types: ['ontology'],
          sources: [sourceSelector],
          includeVersions: true,
          pageSize: 1,
        },
        operation.signal,
      );
    } catch (error) {
      if (!operation.current()) return null;
      operation.fail();
      throw error;
    }
    if (!operation.current()) return null;
    operation.finish();
    const matched =
      response.sources.find((s) => s.sourceAcronym === acronym && sameSystem(s.sourceSystem, provider)) ??
      response.sources.find((s) => s.sourceAcronym === acronym);
    const history = matched?.versions ?? [];
    if (history.length) this.histories.update((map) => new Map(map).set(key, history));
    return history;
  }

  /**
   * How the open history's read ended where it brought no releases: the failure, or null where the
   * server listed none.
   *
   * A failed read says so in the history rather than in the notice above the results, which speaks
   * for the search.
   */
  private readonly historyEnd = signal<{
    readonly key: string;
    readonly acronym: string;
    readonly failure: Message | null;
  } | null>(null);

  /** What the history says in place of its releases once its read has ended without any. */
  protected historyNoteOf(acronym: string, system?: string): readonly Passage[] | null {
    const end = this.historyEnd();
    if (end?.key !== this.historyKey(acronym, system)) return null;
    return end.failure === null
      ? [passage(this.localizer.t('history.none', { acronym }))]
      : this.within('history.failed', 'reason', end.failure);
  }

  protected historySourceLabel(hit: Hit): string {
    const system = sourceSystemLabel(hit.sourceSystem);
    const authority = this.authorityOf(hit);
    return authority && authority.toLowerCase() !== system.toLowerCase() ? `${system} (${authority})` : system;
  }

  protected addedLabelFor(subject: Hit): string | null {
    if (!this.tableMode() || !this.addedHere().has(this.subjectKey(subject))) return null;
    const uri = this.termIriOf(subject);
    const expectedVersion = subject.type === 'property' ? subject.versionId : (this.pinOf(subject)?.id ?? null);
    const present = this.draft().constraints.some((c) => {
      if (!sameSystem(c.sourceSystem, subject.sourceSystem)) return false;
      if (constraintAcronym(c) !== subject.sourceAcronym) return false;
      if ((c.version?.id ?? null) !== expectedVersion) return false;
      switch (subject.type) {
        case 'ontology':
          return c.sourceType === 'ontology';
        case 'branch':
          return c.sourceType === 'ontology-branch' && constraintUri(c) === uri;
        case 'valueSet':
          return c.sourceType === 'value-set' && constraintUri(c) === uri;
        case 'property':
          return c.sourceType === 'ontology-property' && constraintUri(c) === uri;
        case 'class':
          return (c.sourceType === 'ontology-term' || c.sourceType === 'ontology-branch') && constraintUri(c) === uri;
      }
    });
    if (!present) return null;
    const label =
      subject.type === 'class' || subject.type === 'property'
        ? subject.termLabel
        : subject.type === 'branch'
          ? subject.termBaseLabel
          : subject.type === 'valueSet'
            ? valueSetName(subject)
            : (this.sourceOf(subject)?.sourceName ?? subject.sourceAcronym);
    return this.localizer.t('table.added', { label });
  }

  protected historyOf(acronym: string, system?: string): readonly VersionInfo[] {
    return this.histories().get(this.historyKey(acronym, system)) ?? [];
  }

  protected isHistoryOpen(rowKey: string): boolean {
    return this.historyFor() === rowKey;
  }

  /**
   * How many rows of the results grid an ontology or value set result takes: its row, the history
   * the row opens, and the detail. The detail is one row in a table, where it draws a grid of its
   * own. Elsewhere it lays its definition list and its button out in the results grid, on a row
   * each. The list items of those two tabs span this many rows, so each row, history and detail
   * takes its own share of a table host's spare height.
   */
  protected gridRowsOf(hits: readonly (OntologyHit | ValueSetHit)[]): number {
    const detail = this.tableMode() ? 1 : 2;
    return hits.reduce(
      (rows, hit) => rows + 1 + (this.isHistoryOpen(this.keyOf(hit)) ? 1 : 0) + (this.isMarked(hit) ? detail : 0),
      0,
    );
  }

  /** Opens the full history under the row, or closes it if this row already has it open. */
  protected async openHistory(acronym: string, rowKey = acronym, system?: string): Promise<void> {
    if (this.historyFor() === rowKey) {
      this.historyFor.set(null);
      return;
    }
    this.historyFor.set(rowKey);
    this.historyEnd.set(null);
    let failure: Message | null = null;
    try {
      const history = await this.loadHistory(acronym, system);
      if (history === null || history.length) return;
    } catch (error) {
      failure = messageOf(error, phrase('errors.searchFailed'));
    }
    if (!this.state.active || this.historyFor() !== rowKey) return;
    this.historyEnd.set({ key: this.historyKey(acronym, system), acronym, failure });
    this.announcement.set(this.historyNoteOf(acronym, system) ?? []);
  }

  /** Which release the row is currently reading: the pinned one, else the current one. */
  protected isShowing(acronym: string, version: VersionInfo, index: number): boolean {
    const pinned = this.pinned().get(acronym);
    return pinned === undefined ? index === 0 : pinned.id === version.id;
  }

  /**
   * A release's date and hash, each after the name of the column the history shows it in. It is the
   * release's description, so its name stays the text the button shows.
   */
  protected releaseColumns(release: VersionInfo, provider: string): string {
    const date = release.effectiveDate ?? '';
    return [
      `${this.localizer.t('history.source')} ${provider}`,
      ...(date ? [`${this.localizer.t('history.effectiveDate')} ${date}`] : []),
      `${this.localizer.t('history.contentHash')} ${this.shortHash(release.id)}`,
    ].join(', ');
  }

  /**
   * Pins a release chosen from the history.
   *
   * Choosing the current one unpins rather than writing today's version, the same rule stepping
   * forward to current obeys: writing nothing is what keeps latest meaning latest until the
   * template is published.
   */
  protected pinTo(hit: Hit, version: VersionInfo, index: number): void {
    const acronym = hit.sourceAcronym;
    // Clicking the release already showing folds the hierarchy away, and clicking it again brings it
    // back: the release rows are what an author is using at that moment, so the toggle belongs on
    // them as much as on the row above. A different release always opens, since it has something new
    // to show.
    if (this.isShowing(acronym, version, index) && this.isMarked(hit)) {
      this.marked.set(null);
      return;
    }
    for (const [key, request] of this.nodeInFlight) {
      if (key.startsWith(`${acronym}\u0000`)) {
        request.abort();
        this.nodeInFlight.delete(key);
      }
    }
    for (const [key, request] of this.releaseReads) {
      if (key.startsWith(`${acronym}\u0000`)) {
        request.abort();
        this.releaseReads.delete(key);
      }
    }
    for (const [key, entry] of this.hierarchyReads) {
      if (entry.acronym === acronym) {
        this.hierarchyReads.delete(key);
      }
    }
    const updated = new Map(this.pinned());
    if (index === 0) {
      updated.delete(acronym);
    } else {
      updated.set(acronym, version);
    }
    this.setPins(updated);
    // Choosing a release opens the row it belongs to. The release list can be opened from the row's
    // own count without marking it, and a version chosen with no hierarchy on screen shows an author
    // nothing of what they changed — which is the whole of what a release means to a term.
    if (!this.isMarked(hit)) {
      this.mark(hit);
      return;
    }
    // The tree is of a release, so changing the release asks again. Without this the panel looks
    // for a hierarchy under a key nothing has fetched and waits for a read that was never started.
    const marked = this.marked();
    if (marked !== null && (marked.type === 'class' || marked.type === 'branch')) {
      // The two reads are of different terms, so neither waits for the other.
      void this.readHierarchy(marked);
      void this.followPick(acronym);
    } else if (marked?.type === 'valueSet') {
      void this.readValueSet(marked);
    }
  }

  private constraintVersion(constraint: ControlledTermConfig): VersionInfo | undefined {
    if (constraint.version?.id) return constraint.version;
    const acronym = constraintAcronym(constraint);
    const source = this.sourceOf({ sourceSystem: constraint.sourceSystem, sourceAcronym: acronym });
    return source ? source.version : this.observedVersions().get(this.hashKey(constraint.sourceSystem, acronym));
  }

  protected readonly constraintVersions = computed(() =>
    this.displayedDraft().constraints.map((c) => this.constraintVersion(c)),
  );

  /** Enough of a content hash to tell two releases apart, with the whole of it on hover. */
  protected shortHash(id: string | undefined): string {
    return id === undefined ? '' : id.slice(0, 12);
  }

  /**
   * Shortens a long label from the middle, keeping both ends.
   *
   * Some vocabularies put a whole question in the label and its axis codes after it — LOINC has
   * "Have you been diagnosed with melanoma in the past - skin cancer, arising in melanocytes, skin
   * cells that make skin pigment:Find:Pt:^Patient:Ord:PhenX". Cutting the end throws away the codes
   * that say what kind of thing it is, and the two ends together identify it where either alone does
   * not. The full text stays in the row's title, so nothing is lost, only folded.
   */
  protected elide(text: string, max = 96, tail = 28): string {
    return elideText(text, max, tail);
  }

  protected readonly valueSetName = valueSetName;
  protected readonly languageTag = languageTag;
  protected readonly messageLanguage = messageLanguage;

  /**
   * A phrase cut where one of its parameters goes, so the parameter can be an element of its own.
   *
   * A label quoted inside a phrase is in its own language, and only an element can say so. The
   * phrase is translated around a mark and cut at it, so each language keeps its own word order.
   */
  protected around(key: string, parameter: string, params: InterpolationParameters = {}): readonly [string, string] {
    const marked = this.localizer.t(key, { ...params, [parameter]: PARAMETER_MARK });
    const at = marked.indexOf(PARAMETER_MARK);
    return at < 0 ? [marked, ''] : [marked.slice(0, at), marked.slice(at + PARAMETER_MARK.length)];
  }

  /**
   * A phrase that quotes a message as one of its parameters. Someone else's text is a passage of its
   * own in its own language, and the phrase around it stays in the picker's.
   */
  protected within(
    key: string,
    parameter: string,
    message: Message,
    params: InterpolationParameters = {},
  ): readonly Passage[] {
    const language = messageLanguage(message);
    if (language === null)
      return [passage(this.localizer.t(key, { ...params, [parameter]: this.localizer.say(message) }))];
    const [before, after] = this.around(key, parameter, params);
    return [passage(before), passage(this.localizer.say(message), language), passage(after)];
  }

  /**
   * Why a tree is missing. The store's own sentence when it answered, and otherwise the phrase that
   * says the tree could not be read, quoting whatever explains it.
   */
  protected refusalPassages(refusal: { readonly answered: boolean; readonly reason: Message }): readonly Passage[] {
    return refusal.answered
      ? [this.localizer.passage(refusal.reason)]
      : this.within('tree.unreadable', 'reason', refusal.reason);
  }

  protected labelsOf(refs: readonly TermRef[] | undefined, limit = 4): string {
    return (refs ?? [])
      .slice(0, limit)
      .map((ref) => ref.termLabel ?? ref.termIri)
      .join(', ');
  }

  protected onInput(event: Event): void {
    this.text.set((event.target as HTMLInputElement).value);
  }

  /** Whether the text is too short to search every ontology with. */
  private readonly belowFloor = computed(() => {
    const query = this.queryText();
    return (
      query.length > 0 &&
      hasFewerGraphemes(query, MIN_CORPUS_QUERY) &&
      this.narrowedTo().length === 0 &&
      this.effectiveSources().length === 0
    );
  });

  /**
   * Enter asks a failed search again. The text has not changed, so nothing else would, and an
   * author had to edit it and change it back.
   */
  protected askAgain(event: Event): void {
    if ((event as KeyboardEvent).isComposing || this.readOnly() || !this.askable()) return;
    const pageFailure = this.loadMoreError();
    if (pageFailure && pageFailure.kind === this.activeTab()) {
      this.retryLoadMore();
      return;
    }
    clearTimeout(this.debounce);
    void this.run(this.queryText());
  }

  /** Retries only the failed next page, preserving results already loaded above it. */
  protected retryLoadMore(): void {
    const pageFailure = this.loadMoreError();
    if (!pageFailure) return;
    this.loadMoreError.set(null);
    this.error.set(null);
    void this.loadMore(pageFailure.kind, true);
  }

  /** Whether a search failed that asking again could answer. One that is too short or has no server could not. */
  protected readonly askable = computed(
    () =>
      this.error() !== null &&
      !this.searching() &&
      !this.belowFloor() &&
      this.configurationError() === null &&
      serverBase(this.terminologyBaseUrl()) !== null,
  );

  /** The same, from the notice's own button. The button leaves with the notice, so focus goes to the search box. */
  protected tryAgain(event: Event): void {
    this.searchBox()?.nativeElement.focus();
    this.askAgain(event);
  }

  private readonly searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox');

  /**
   * Puts the keyboard in the search box, for the element's own `focus()`. A host that opens the
   * picker in a dialog calls it before the picker has drawn, so it waits for the box.
   */
  readonly focusSearch = (options?: FocusOptions): void => {
    const box = this.searchBox()?.nativeElement;
    if (box) box.focus(options);
    else afterNextRender(() => this.searchBox()?.nativeElement.focus(options), { injector: this.injector });
  };

  /**
   * Opens a folded label, or closes it, and selects the first row it opens onto.
   *
   * Opening a fold is an author asking about that label, and the first row is the answer they are
   * most likely to want — so the bar names it without a second click. Selecting rather than marking:
   * the highlight and the phrase cost nothing, where opening the panel would fetch a hierarchy for
   * every fold an author glances into.
   */
  protected toggle(label: string, hits: readonly Hit[] = []): void {
    const opening = this.expanded() !== label;
    const tab = this.activeTab();
    this.expandedByTab.update((open) => ({ ...open, [tab]: opening ? label : null }));
    if (opening) this.lastOpened.update((opened) => ({ ...opened, [tab]: label }));
    const first = hits[0];
    if (opening && first !== undefined && !hits.some((hit) => this.isSelected(hit))) {
      this.setPick(first);
      // Except where its release is fixed. A pick there is recorded only once that release is
      // known to hold it, and nothing else read it for a row shown without its tree, so the bar
      // said the release was being checked and Use stayed off until the row was clicked.
      if ((first.type === 'class' || first.type === 'branch') && this.releaseOf(first)) {
        void this.readHierarchy(first);
      }
    }
  }

  /** Identifies a row across the five kinds, which have no one identifier between them. */
  protected keyOf(hit: Hit): string {
    const cached = CedarEmbeddableTermPicker.hitKeys.get(hit);
    if (cached !== undefined) return cached;
    const source = sourceKey(hit);
    let key: string;
    if (hit.type === 'ontology') {
      key = JSON.stringify(['ontology', source]);
    } else if (hit.type === 'property') {
      key = JSON.stringify(['property', source, hit.propertyKind, hit.termIri, hit.versionId]);
    } else if (hit.type === 'class') {
      key = JSON.stringify(['class', source, hit.termIri]);
    } else {
      key = JSON.stringify([hit.type, source, hit.termBaseIri]);
    }
    CedarEmbeddableTermPicker.hitKeys.set(hit, key);
    return key;
  }

  /** The IRI a constraint would carry, which differs by kind: a class names one, a branch its root. */
  protected termIriOf(hit: Hit): string {
    if (hit.type === 'class' || hit.type === 'property') {
      return hit.termIri;
    }
    // An ontology is addressed by its acronym within its system, not by a term IRI.
    return hit.type === 'ontology' ? hit.sourceAcronym : hit.termBaseIri;
  }

  /**
   * An IRI split where its local name begins, so the bar can hold the two apart.
   *
   * The namespace takes most of an IRI's length and the local name identifies the term, so a plain
   * ellipsis at the end of the line hides the only part worth reading. Split at the last separator,
   * the layout can collapse the first half and keep the second whole.
   */
  protected namespaceOf(iri: string): string {
    return iri.slice(0, iri.length - this.localNameOf(iri).length);
  }

  protected localNameOf(iri: string): string {
    const cut = Math.max(iri.lastIndexOf('/'), iri.lastIndexOf('#'));
    return cut < 0 ? iri : iri.slice(cut + 1);
  }

  /** The ontology's own IRI, which an ontology constraint records in place of a term's. */
  protected sourceIriOf(hit: Hit): string {
    return this.sourceOf(hit)?.sourceIri ?? '';
  }

  /**
   * The other names a term goes by, capped at what a panel can hold.
   *
   * Capped because a source decides what a synonym is, and some decide oddly: BPT records
   * "Description: …" and "Link: https://…" as exact synonyms of Melanoma, twenty-one names in all.
   * The cap keeps a well-behaved term readable without hiding that the odd one has more.
   */
  protected namesOf(hit: Hit): readonly MatchedLabel[] | undefined {
    const names = hit.type === 'class' || hit.type === 'branch' ? hit.names : undefined;
    return names?.length ? names.slice(0, NAME_LIMIT) : undefined;
  }

  protected moreNames(hit: Hit): number {
    const names = hit.type === 'class' || hit.type === 'branch' ? hit.names : undefined;
    return Math.max((names?.length ?? 0) - NAME_LIMIT, 0);
  }

  /**
   * What tells a row apart from its twins, where it has any.
   *
   * A fold gathers one label across ontologies, and an ontology can offer that label more than
   * once: ACESO merges three vocabularies and labels a class "Disease" in each, so two of its rows
   * carry the same acronym, the same name and the same release. Saying this on every row was noise;
   * saying it on none left rows an author cannot tell apart. It is said where it distinguishes.
   *
   * The parent usually does. Where it does not, the term's own identifier is what is left: GENEPIO
   * imports "disease" from three upstream vocabularies and files all three under "disposition", so
   * three rows read identically down to the parent and are told apart only as DOID:4, MONDO:0000001
   * and OGMS:0000031.
   */
  protected distinguisher(hits: readonly Hit[], hit: Hit): string {
    const twins = CedarEmbeddableTermPicker.twinsOf(hits, hit);
    if (twins.length < 2) {
      return '';
    }
    return this.byParent(twins)
      ? this.localizer.t('results.under', { label: this.parentOf(hit) })
      : CedarEmbeddableTermPicker.shortId(this.termIriOf(hit));
  }

  /** The rows of a fold from the hit's own ontology, the hit among them. */
  private static twinsOf<T extends Hit>(hits: readonly T[], hit: Hit): readonly T[] {
    let byOntology = CedarEmbeddableTermPicker.twinIndex.get(hits);
    if (!byOntology) {
      const grouped = new Map<string, Hit[]>();
      for (const other of hits) {
        const key = sourceKey(other);
        const twins = grouped.get(key);
        if (twins) twins.push(other);
        else grouped.set(key, [other]);
      }
      byOntology = grouped;
      CedarEmbeddableTermPicker.twinIndex.set(hits, byOntology);
    }
    return (byOntology.get(sourceKey(hit)) ?? []) as readonly T[];
  }

  /**
   * A fold's rows by ontology, kept for as long as the fold's list exists.
   *
   * Every row of an open fold asks for its twins three times a pass, and filtering the fold each
   * time made a fold of a few hundred rows cost a few hundred thousand comparisons a pass. A list of
   * hits is never changed once made, so the grouping holds for as long as the list does.
   */
  private static readonly twinIndex = new WeakMap<readonly Hit[], ReadonlyMap<string, readonly Hit[]>>();

  private readonly byParentCache = computed(() => {
    if (this.severalReleases().size > 0) this.marked();
    this.effectiveSources();
    this.hierarchies();
    this.pinned();
    this.fieldScope();
    return new WeakMap<readonly Hit[], boolean>();
  });

  private readonly stepperCache = computed(() => {
    this.sourceIndex();
    this.pinned();
    this.fieldScope();
    this.selectionMode();
    this.localizer.language();
    return new Map<string, StepperVM>();
  });

  protected stepperOf(acronym: string): StepperVM {
    const cache = this.stepperCache();
    let held = cache.get(acronym);
    if (held !== undefined) return held;
    const version = this.versionOf(acronym);
    const pinned = this.isPinned(acronym);
    const versionTitle = version ? this.localizer.t('stepper.versionTitle', { version }) : '';
    const count = this.versionCount(acronym);
    held = {
      version,
      pinned,
      versionTitle,
      count,
      ofText: count === undefined ? '' : this.localizer.t('stepper.of', { count }),
      showAllReleasesTitle:
        count === undefined ? '' : this.localizer.plural('stepper.showAllReleases', count, { acronym }),
      releasesOfText: count === undefined ? '' : this.localizer.plural('stepper.releasesOf', count, { acronym }),
    };
    cache.set(acronym, held);
    return held;
  }

  private readonly childGroupCache = computed(() => {
    if (this.severalReleases().size > 0) this.marked();
    this.effectiveSources();
    this.sourceIndex();
    this.hierarchies();
    this.pinned();
    this.fieldScope();
    this.selectionMode();
    this.localizer.language();
    return new WeakMap<readonly Hit[], ChildGroupVM>();
  });

  /** Precomputed view-models and release-button presence for one expanded group's child hits. */
  protected childGroupOf(hits: readonly (ClassHit | BranchHit)[]): ChildGroupVM {
    const cache = this.childGroupCache();
    const cached = cache.get(hits);
    if (cached !== undefined) return cached;
    let hasReleases = false;
    const rows: ChildVM[] = [];
    for (const hit of hits) {
      if (!hasReleases && this.versionCount(hit.sourceAcronym) !== undefined) {
        hasReleases = true;
      }
      const source = this.sourceOf(hit);
      const listSource = this.listSourceOf(hit);
      const who = listSource ?? hit.sourceAcronym;
      const sourceName = listSource === null ? (source?.sourceName ?? hit.sourceAcronym) : '';
      const authority = providerLabel(source?.authorityLabel ?? source?.authority ?? '');
      const twins = CedarEmbeddableTermPicker.twinsOf(hits, hit);
      let apart = '';
      let byId = false;
      let parent = '';
      if (twins.length >= 2) {
        if (this.byParent(twins)) {
          parent = this.parentOf(hit);
          apart = this.localizer.t('results.under', { label: parent });
        } else {
          byId = true;
          apart = CedarEmbeddableTermPicker.shortId(this.termIriOf(hit));
        }
      }
      const replacedByText =
        hit.type === 'class' && hit.replacedBy
          ? this.localizer.t('detail.replacedBy', { term: hit.replacedBy.termLabel ?? hit.replacedBy.termIri })
          : '';
      const line = CedarEmbeddableTermPicker.line(
        [who],
        hit.type === 'class' ? [sourceName, authority, apart, replacedByText] : [sourceName, authority, apart],
      );
      const descendantsText =
        hit.type === 'branch' ? this.localizer.plural('counts.descendants', this.descendantsOf(hit)) : '';
      rows.push({
        hit,
        key: this.keyOf(hit),
        who,
        sourceName,
        authority,
        apart,
        byId,
        parent,
        replacedByText,
        line,
        descendantsText,
      });
    }
    const result: ChildGroupVM = { hasReleases, rows };
    cache.set(hits, result);
    return result;
  }

  /**
   * One choice for a whole set of twins, not one a row.
   *
   * Deciding per row gave BAO's two rows a parent on one and an identifier on the other, so the
   * column held two kinds of thing and answered neither "which parent" nor "which term". Parents are
   * used only where they tell every twin apart.
   */
  private byParent(twins: readonly Hit[]): boolean {
    const cache = this.byParentCache();
    const cached = cache.get(twins);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    let distinct = true;
    for (const twin of twins) {
      const parent = this.parentOf(twin);
      if (parent === '' || seen.has(parent)) {
        distinct = false;
        break;
      }
      seen.add(parent);
    }
    cache.set(twins, distinct);
    return distinct;
  }

  /**
   * The parent a row names, in the release the row shows.
   *
   * The search read the current release, and a term's parent can move between releases: DOID files
   * "tricuspid valve disease" under "thoracic disease" today and under "cardiovascular system
   * disease" in 2023 and before. So the parent is the one the row's own release records once that
   * release's hierarchy has been read, and the search's until then.
   */
  private parentOf(hit: Hit): string {
    if (hit.type !== 'class' && hit.type !== 'branch') return '';
    const read = this.hierarchyOf(hit);
    const path = read === undefined ? hit.path : read.path;
    const step = path?.[path.length - 1];
    return step === undefined ? '' : (step.termLabel ?? step.termIri);
  }

  /**
   * The tail of an IRI as a source and a local name, which is how OBO vocabularies are cited.
   *
   * Falls back to the whole IRI where it does not end in something of that shape, since an
   * identifier an author cannot recognise still tells two rows apart.
   */
  private static shortId(iri: string): string {
    const tail = iri.split(/[/#]/).pop() ?? iri;
    const obo = /^([A-Za-z][\w-]*)_(.+)$/.exec(tail);
    return obo === null ? tail : `${obo[1]}:${obo[2]}`;
  }

  protected readonly pickedKey = computed(() => {
    const picked = this.picked();
    return picked === null ? null : this.keyOf(picked);
  });

  protected readonly markedKey = computed(() => {
    const marked = this.marked();
    return marked === null ? null : this.keyOf(marked);
  });

  /**
   * Whether this row is the selection — which outlives its panel.
   *
   * Collapsing a hierarchy and unselecting a row are different acts, and clicking the row does the
   * first: what an author selected is still what they selected once they have folded the tree away.
   * So the highlight follows the selection and the panel follows the mark.
   */
  protected isSelected(hit: Hit): boolean {
    return this.pickedKey() === this.keyOf(hit);
  }

  protected isMarked(hit: Hit): boolean {
    return this.markedKey() === this.keyOf(hit);
  }

  /**
   * What a result row's button says after its name: that the row is the selection, in the words of
   * the bar's heading. A button takes no selected state, and the row's tint alone says nothing to a
   * screen reader. Empty otherwise, which also keeps a title on the button from being read after its
   * name.
   */
  protected selectedWords(hit: Hit, key = this.keyOf(hit)): string {
    if (this.pickedKey() !== key) return '';
    return this.localizer.t(`selection.heading.${hit.type === 'class' ? 'term' : hit.type}`);
  }

  /**
   * The name of a pinned release that a later reading of the same source has corrected, or null.
   * The pin still resolves, so it is said rather than changed underneath the author.
   */
  protected supersededRelease(hit: Hit): string | null {
    const pinned = this.pinOf(hit);
    const version = this.sourceOf(hit)?.version;
    return pinned && version?.superseded === true ? this.nameOf(pinned) : null;
  }

  /** What the source says a term means, where it says anything. */
  protected definitionOf(hit: Hit): string | undefined {
    return hit.type === 'class' ? hit.definition : undefined;
  }

  /** Forward pointer clicks on non-button chrome of a result row to its primary button. */
  private onRowChromeClick(event: MouseEvent): void {
    const target = event.composedPath()[0] ?? event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('button, a, input, select, textarea, summary')) return;
    target.closest('.pick')?.querySelector<HTMLButtonElement>('button.opens')?.click();
  }

  /** Forward double-clicks on non-button chrome of a result row to its primary button. */
  private onRowChromeDblClick(event: MouseEvent): void {
    const target = event.composedPath()[0] ?? event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('button, a, input, select, textarea, summary')) return;
    target
      .closest('.pick')
      ?.querySelector<HTMLButtonElement>('button.opens')
      ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: false, cancelable: true }));
  }

  /**
   * Marks a row, or closes the one already marked.
   *
   * The panel a mark opens has no dismissal of its own, and a tree deep enough to fill the list is
   * exactly when an author wants it gone. Clicking the row again is where they will try, so that is
   * what closes it. The selection survives: closing the panel says nothing about what was chosen.
   */
  protected mark(hit: Hit): void {
    if (this.isMarked(hit)) {
      // Closes the panel and leaves the row selected.
      this.marked.set(null);
      this.setPick(hit);
      return;
    }
    this.marked.set(hit);
    this.setPick(hit);
    this.treeStop.set(null);
    this.reveal();
    if (hit.type === 'class' || hit.type === 'branch') {
      void this.readHierarchy(hit).then(() => {
        if (this.state.active && this.marked() === hit) this.reveal();
      });
    } else if (hit.type === 'valueSet') {
      void this.readValueSet(hit);
    }
  }

  /** Picks the property an open detail has read, which gives the detail its full height. */
  protected propertyRead(hit: PropertyHit | null): void {
    this.setPick(hit);
    if (hit !== null) this.reveal();
  }

  /**
   * Scrolls the opened row and what it opened into view, in the picker's own boxes and no further.
   * A host that limits the picker's height can make the element itself one of them.
   *
   * A row low in a short list opened below the fold, and its button with it. Each box moves only as
   * far as the row needs. The page around the picker stays where the author has it.
   */
  private reveal(): void {
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot ?? this.host.nativeElement;
        const opened =
          root.querySelector('.results .selection-detail')?.closest('.hit > *, li') ??
          root.querySelector('.results cetp-property-detail')?.closest('li');
        const row = opened?.querySelector('.row.marked, .child.marked, .marked') ?? opened;
        if (!opened || !row) return;
        for (const box of [
          root.querySelector('.results'),
          root.querySelector('section.picker'),
          this.host.nativeElement,
        ]) {
          if (!box) continue;
          const view = box.getBoundingClientRect();
          const top = Math.min(row.getBoundingClientRect().top, opened.getBoundingClientRect().top) - view.top;
          const bottom = opened.getBoundingClientRect().bottom - view.bottom;
          if (bottom > 0) box.scrollTop += Math.min(bottom, top);
          else if (top < 0) box.scrollTop += top;
        }
      },
      { injector: this.injector },
    );
  }

  /**
   * Asks whether the pinned release holds a value set, once per value set and release.
   *
   * A value-set row shows no tree, so the read is only the check `unrecordable` waits on, and a
   * row of an unpinned collection needs none: its constraint records no release to disagree with.
   */
  private async readValueSet(hit: ValueSetHit): Promise<void> {
    const version = this.releaseOf(hit);
    if (!version) return;
    const key = this.heldKey(hit, version);
    if (this.hierarchies().has(key) && this.hierarchies().get(key)?.kind !== 'failed') return;
    const operation = this.state.begin(`valueSet:${key}`, () => this.treeQuestion(hit.sourceAcronym));
    const signal = this.readSignal(hit.sourceAcronym, version);
    let outcome: HierarchyOutcome;
    try {
      outcome = await this.client.hierarchy(
        this.treeSource(hit.sourceAcronym, hit.sourceSystem),
        hit.termBaseIri,
        version,
        signal,
        undefined,
        'valueSet',
      );
    } catch (error) {
      // As for a tree, a read that failed says nothing about the release, and the bar says so.
      outcome = { kind: 'failed', reason: messageOf(error, String(error)) };
    }
    if (!operation.current() || signal.aborted) return;
    operation.finish();
    this.hierarchies.update((held) => boundedSet(held, key, outcome));
    // A release the field pins that lacks the value set sends the check on to the next one.
    if (outcome.kind === 'absent' && this.releaseOf(hit) !== version) return this.readValueSet(hit);
  }

  /**
   * Fetches where a term sits, once per term.
   *
   * Its own call rather than part of the search: a page is twenty-five terms and an author asks
   * this of the one they marked. Held once fetched, so re-marking a row costs nothing.
   */
  private readHierarchy(hit: ClassHit | BranchHit): Promise<void> {
    // Keyed by release as well as by term: a hierarchy belongs to a release, so stepping an
    // ontology back asks again rather than redrawing the shape the current one happens to have.
    const release = this.releaseOf(hit);
    const key = this.heldKey(hit, release);
    const held = this.hierarchies().get(key);
    if (held !== undefined && held.kind !== 'failed') {
      if (held.kind === 'absent') {
        const marked = this.marked();
        const focus = marked === null ? null : this.treeFocus(marked);
        if (focus !== null && this.heldKey(focus, this.releaseOf(focus)) === key)
          this.announcement.set(this.refusalPassages({ answered: true, reason: held.reason }));
      }
      return Promise.resolve();
    }
    // One read for one question, however many ask it. Stepping a release asked for the marked
    // term's tree and its open group asked again, and the second request superseded the first
    // without stopping it: two reads went out, and what waited on the first went on too early.
    const question = `${key}\u0000${this.treeQuestion(hit.sourceAcronym)}`;
    const reading = this.hierarchyReads.get(question);
    if (reading) return reading.read;
    const read = this.fetchHierarchy(hit, key, release).finally(() => {
      if (this.hierarchyReads.get(question)?.read === read) this.hierarchyReads.delete(question);
    });
    this.hierarchyReads.set(question, { acronym: hit.sourceAcronym, read });
    return read;
  }

  private async fetchHierarchy(hit: ClassHit | BranchHit, key: string, release: string | undefined): Promise<void> {
    const iri = this.termIriOf(hit);
    const nodeKey = this.nodeKey(hit.sourceAcronym, iri, release, hit.sourceSystem);
    const operation = this.state.begin(`hierarchy:${key}`, () => this.treeQuestion(hit.sourceAcronym));
    const signal = this.readSignal(hit.sourceAcronym, release);
    let outcome: HierarchyOutcome;
    try {
      outcome = await this.client.hierarchy(this.treeSource(hit.sourceAcronym, hit.sourceSystem), iri, release, signal);
    } catch (error) {
      // A hierarchy is context, not the answer, so a failure leaves the panel without it rather
      // than replacing the results. What it must not do is claim the store holds nothing: nothing
      // was read, and the row says so instead.
      outcome = { kind: 'failed', reason: messageOf(error, String(error)) };
    }
    if (!operation.current() || signal.aborted) return;
    operation.finish();
    this.hierarchies.update((held) => boundedSet(held, key, outcome));
    // A release the field pins that lacks the term sends the read on to the next one.
    if (outcome.kind === 'absent' && this.releaseOf(hit) !== release) return this.readHierarchy(hit);
    const marked = this.marked();
    const focus = marked === null ? null : this.treeFocus(marked);
    const isFocused = focus !== null && this.heldKey(focus, this.releaseOf(focus)) === key;
    if (outcome.kind !== 'found') {
      // The row says why there is no tree where the tree would have been, which an author listening
      // for the tree would not otherwise hear.
      if (isFocused)
        this.announcement.set(this.refusalPassages({ answered: outcome.kind === 'absent', reason: outcome.reason }));
      return;
    }
    // The term itself opens, since what is under it is the first thing an author looks at. Its
    // ancestors stay closed: opening one shows what else is beside the path, which is a question
    // asked of one ancestor at a time and not of all of them at once.
    this.openNodes.update((nodes) => new Set(nodes).add(nodeKey));
    this.setCachedNode(nodeKey, outcome.hierarchy);
    if (isFocused) {
      afterNextRender(
        () => {
          if (operation.current()) this.revealTreeTerm();
        },
        { injector: this.injector },
      );
    }
  }

  /**
   * Scrolls the tree to the term it was read for.
   *
   * A term sits at the bottom of its own ancestry, and a deep one has more ancestors than the box
   * has room for: MESH reaches "Mice" through eight steps, so the box opened full of Eukaryota,
   * Animals, Chordata and the term itself was below the fold, in a tree that exists to show where
   * the term sits. The box is scrolled rather than the row asked to scroll itself into view, which
   * would also move the panel the tree is in and take the row the author came from off screen.
   */
  private revealTreeTerm(): void {
    // The rows are in the shadow tree, and the host element's own `querySelector` does not reach
    // into it: searching the host found nothing and scrolled nothing.
    const root: ParentNode = this.host.nativeElement.shadowRoot ?? this.host.nativeElement;
    const term = root.querySelector<HTMLElement>('.tree .node.self');
    const tree = term?.closest<HTMLElement>('.tree');
    if (!term || !tree) {
      return;
    }
    const offset = term.getBoundingClientRect().top - tree.getBoundingClientRect().top;
    tree.scrollTop = Math.max(0, tree.scrollTop + offset - (tree.clientHeight - term.offsetHeight) / 2);
  }

  private hierarchyOutcomeOf(hit: Hit): HierarchyOutcome | undefined {
    return this.hierarchies().get(this.heldKey(hit, this.releaseOf(hit)));
  }

  /** The tree, where one was read. */
  protected hierarchyOf(hit: Hit): Hierarchy | undefined {
    const outcome = this.hierarchyOutcomeOf(hit);
    return outcome?.kind === 'found' ? outcome.hierarchy : undefined;
  }

  /**
   * How many terms lie under a branch in the release its row shows.
   *
   * A search reads each source's current release, and choosing an older one changes the release a
   * row names without searching again. So the count is the pinned release's once that release's
   * hierarchy has been read. Taken from the search alone, DOID's "disease" went on saying 12,220
   * beside 2025-12-23, a release in which it has 12,000.
   */
  protected descendantsOf(hit: BranchHit): number {
    return this.hierarchyOf(hit)?.descendantCount ?? hit.descendantCount;
  }

  /**
   * Why there is no tree, or null while one is still being read.
   *
   * `answered` separates the store having said what it holds from a request that never got an
   * answer. The row says different things about the two, and it used to say the first about both.
   */
  protected hierarchyRefusal(hit: Hit): { readonly answered: boolean; readonly reason: Message } | null {
    const outcome = this.hierarchyOutcomeOf(hit);
    if (outcome === undefined || outcome.kind === 'found') {
      return null;
    }
    return { answered: outcome.kind === 'absent', reason: outcome.reason };
  }

  /**
   * Keys a node of the tree: the pair that addresses a term, and the release it was read at.
   *
   * The release belongs in the key for the same reason it belongs in the request — a term's
   * children differ between two of them, and a node opened before a step would otherwise be
   * redrawn from what the other release holds.
   */
  private nodeKey(
    acronym: string,
    iri: string,
    release = this.hierarchyVersion(acronym),
    system = this.hierarchySystem(acronym),
  ): string {
    const key = `${acronym}\u0000${iri}\u0000${isUnversioned(system) ? '' : (release ?? '')}`;
    const provider = systemOf(system);
    return provider === DEFAULT_SOURCE_SYSTEM ? key : `${key}\u0000${provider}`;
  }

  private treeSource(sourceAcronym: string, system = this.hierarchySystem(sourceAcronym)): SourceRef | string {
    const sourceSystem = systemOf(system);
    return sourceSystem === DEFAULT_SOURCE_SYSTEM ? sourceAcronym : { sourceSystem, sourceAcronym };
  }

  /** A node opened or paged from the tree inherits the source of the marked result. */
  private hierarchySystem(acronym: string): string | undefined {
    const hit = this.marked();
    if (hit?.sourceAcronym === acronym) return hit.sourceSystem;
    return this.effectiveSources().find((source) => source.sourceAcronym === acronym)?.sourceSystem;
  }

  /**
   * Opens or closes a node of the tree, reading its children the first time it opens.
   *
   * Lazily, because a hierarchy is a tree and not a list: SNOMED's clinical findings run to
   * hundreds of thousands of concepts, and an author opens the handful on their way down.
   */
  protected async toggleNode(acronym: string, iri: string): Promise<void> {
    if (this.openNodes().has(this.nodeKey(acronym, iri))) {
      this.openNodes.update((nodes) => {
        const next = new Set(nodes);
        next.delete(this.nodeKey(acronym, iri));
        return next;
      });
      return;
    }
    await this.openNode(acronym, iri);
  }

  /**
   * Reads on when a tree is scrolled near its end, as the results list does.
   *
   * A tree scrolls what has been fetched, which is at most a hundred children — so its scrollbar ended
   * long before the node did, and a button had to stand in for the rest of the scroll. Scrolling is
   * the natural way to ask for more of a list, so it is what asks.
   *
   * The node topped up is the last one on screen that has children left, which is the one whose
   * list the author has just reached the bottom of.
   */
  protected onTreeScroll(event: Event, hit: Hit): void {
    const tree = event.target as HTMLElement;
    if (tree.scrollHeight - tree.scrollTop - tree.clientHeight >= tree.clientHeight) {
      return;
    }
    const node = nodeToExtend(this.treeRows(hit), (row) => this.drainedNodes.has(row.key));
    if (node) {
      void this.showMore(node.acronym, node.iri);
    }
  }

  /** One read in flight a node, so a scroll that overtakes an earlier one does not race it. */
  private readonly nodeInFlight = new Map<string, AbortController>();

  /**
   * Nodes whose last page of children added none, so scrolling stops asking for more of them.
   *
   * A server that counts more children than it serves would otherwise be asked again on every scroll.
   */
  private readonly drainedNodes = new Set<string>();

  /** Adds the next page of a node's children, keeping the ones already drawn. */
  private async showMore(acronym: string, iri: string): Promise<void> {
    if (this.nodeInFlight.has(this.nodeKey(acronym, iri)) || this.drainedNodes.has(this.nodeKey(acronym, iri))) return;
    const held = this.nodes().get(this.nodeKey(acronym, iri));
    if (!held) {
      return;
    }
    await this.readChildren(acronym, iri, held.children?.length ?? 0);
  }

  /**
   * Reads the next page of a node's children and adds them to the ones already drawn.
   *
   * The node keeps its own path and counts; only the children change, so extending a node does not
   * redraw the tree around it.
   */
  private async readChildren(acronym: string, iri: string, offset: number): Promise<void> {
    const key = this.nodeKey(acronym, iri);
    // One read a node: a scroll that reaches the end twice in quick succession would otherwise ask
    // for the same page twice and draw it twice.
    this.nodeInFlight.get(key)?.abort();
    const operation = this.state.begin(`children:${key}`, () => this.treeQuestion(acronym));
    const attempt = new AbortController();
    this.nodeInFlight.set(key, attempt);
    try {
      const outcome = await this.client.hierarchy(
        this.treeSource(acronym),
        iri,
        this.hierarchyVersion(acronym),
        attempt.signal,
        offset,
      );
      if (!operation.current() || attempt.signal.aborted) return;
      if (outcome.kind !== 'found') {
        operation.fail();
        this.error.set(outcome.reason);
        return;
      }
      operation.finish();
      this.error.set(null);
      const found = outcome.hierarchy;
      this.nodes.update((held) => {
        const entry = held.get(key);
        if (!entry) return held;
        const previous = entry.children ?? [];
        // A child is drawn once, though a page that overlaps the last names it again.
        const drawn = new Set(previous.map((child) => child.termIri));
        const added = (found.children ?? []).filter((child) => !drawn.has(child.termIri));
        if (added.length === 0) this.drainedNodes.add(key);
        return new Map(held).set(key, { ...found, children: [...previous, ...added] });
      });
    } catch (error) {
      if (operation.current() && !attempt.signal.aborted) {
        operation.fail();
        this.error.set(messageOf(error, phrase('errors.searchFailed')));
      }
    } finally {
      if (this.nodeInFlight.get(key) === attempt) this.nodeInFlight.delete(key);
    }
  }

  private setCachedNode(key: string, value: Hierarchy | null): void {
    const evicted: string[] = [];
    this.nodes.update((held) => boundedSet(held, key, value, MAX_CACHED_TREES, (dropped) => evicted.push(dropped)));
    if (evicted.length === 0) return;
    for (const dropped of evicted) {
      this.drainedNodes.delete(dropped);
      this.nodeInFlight.get(dropped)?.abort();
      this.nodeInFlight.delete(dropped);
    }
    this.openNodes.update((open) => {
      let next: Set<string> | null = null;
      for (const dropped of evicted) {
        if (!open.has(dropped)) continue;
        next ??= new Set(open);
        next.delete(dropped);
      }
      return next ?? open;
    });
  }

  /** Opens a node, reading its children the first time. Idempotent, so a path can be walked open. */
  private async openNode(acronym: string, iri: string): Promise<void> {
    const key = this.nodeKey(acronym, iri);
    this.openNodes.update((nodes) => new Set(nodes).add(key));
    if (this.nodes().get(key)) {
      return;
    }
    const operation = this.state.begin(`node:${key}`, () => this.treeQuestion(acronym));
    const closeIfUnread = () => {
      if (!this.nodes().has(key)) {
        this.openNodes.update((nodes) => {
          if (!nodes.has(key)) return nodes;
          const next = new Set(nodes);
          next.delete(key);
          return next;
        });
      }
    };
    const release = this.hierarchyVersion(acronym);
    const signal = this.readSignal(acronym, release);
    try {
      const outcome = await this.client.hierarchy(this.treeSource(acronym), iri, release, signal);
      if (!operation.current() || signal.aborted) {
        closeIfUnread();
        return;
      }
      operation.finish();
      this.error.set(outcome.kind === 'found' ? null : outcome.reason);
      this.setCachedNode(key, outcome.kind === 'found' ? outcome.hierarchy : null);
    } catch (error) {
      if (!operation.current() || signal.aborted) {
        closeIfUnread();
        return;
      }
      operation.fail();
      this.error.set(messageOf(error, phrase('errors.searchFailed')));
      this.setCachedNode(key, null);
    }
  }

  /**
   * Carries a selected term across a change of release.
   *
   * An author reading a term deep in one release and stepping to another means to see that term
   * there, not to be returned to the row they started from. So the same IRI is looked for in the
   * new release and the tree opened down to it. A release that does not contain it — a term added
   * since, or removed — falls back to the row's own term, which every release of it has.
   */
  private async followPick(acronym: string): Promise<void> {
    const picked = this.picked();
    const marked = this.marked();
    if (picked === null || marked === null || picked.type !== 'class' || picked.sourceAcronym !== acronym) {
      return;
    }
    if (marked.type !== 'class' && marked.type !== 'branch') {
      return;
    }
    if (this.termIriOf(marked) === picked.termIri) {
      return;
    }
    // Read it the way the panel reads any focus term, so the tree the new release draws is held
    // under the same key the panel looks it up by. Fetching it directly here left the re-rooted
    // panel waiting on a read that had already happened and been thrown away.
    const operation = this.state.begin('follow', () => this.treeQuestion(acronym));
    const trackedKey = this.subjectKey(picked);
    this.following.set(trackedKey);
    try {
      await this.readHierarchy(picked);
      if (!operation.current() || this.picked() !== picked || this.marked() !== marked) return;
      const found = this.hierarchyOf(picked);
      if (found === undefined) {
        // If the release does not hold the term, fall back to the row's own term. A failed read
        // keeps the pick so the failure stays visible rather than silently resetting the selection.
        if (this.hierarchyOutcomeOf(picked)?.kind === 'absent') this.setPick(marked);
        return;
      }
      // What the term links to and how it is defined are the new release's, as its label is.
      const { links: _links, definition: _definition, ...term } = picked;
      this.setPick({
        ...term,
        termLabel: found.termLabel,
        ...(found.links === undefined ? {} : { links: found.links }),
        ...(found.definition === undefined ? {} : { definition: found.definition }),
      });
    } finally {
      if (this.following() === trackedKey) this.following.set(null);
    }
  }

  /**
   * The tree under a marked term, flattened to rows with a depth apiece.
   *
   * Flattened rather than rendered by recursion: the shape is a list of lines on screen, one
   * template renders it, and a row can be reasoned about — and tested — by its depth and its key
   * rather than by where it sits in a nest of outlets.
   */
  protected treeRows(hit: Hit): readonly TreeRow[] {
    const tree = this.hierarchyOf(hit);
    if (!tree) return [];
    const release = this.releaseOf(hit);
    const nodes = this.nodes();
    const open = this.openNodes();
    const held = this.drawnTrees.get(tree);
    if (
      held &&
      held.acronym === hit.sourceAcronym &&
      held.release === release &&
      held.nodes === nodes &&
      held.open === open
    ) {
      return held.rows;
    }
    const rows = hierarchyRows(tree, hit.sourceAcronym, nodes, open, (iri) =>
      this.nodeKey(hit.sourceAcronym, iri, release, hit.sourceSystem),
    );
    this.drawnTrees.set(tree, { acronym: hit.sourceAcronym, release, nodes, open, rows });
    return rows;
  }

  /**
   * The rows last drawn from each tree, with what they were drawn from.
   *
   * Flattening walks the whole tree, and the template asked for it on every pass, scrolls included.
   * The tree and the maps of read and open nodes are replaced rather than changed, so rows drawn from
   * the same three are the same rows.
   */
  private readonly drawnTrees = new WeakMap<
    Hierarchy,
    {
      readonly acronym: string;
      readonly release: string | undefined;
      readonly nodes: ReadonlyMap<string, Hierarchy | null>;
      readonly open: ReadonlySet<string>;
      readonly rows: readonly TreeRow[];
    }
  >();

  /** A term reached by browsing, shaped as the constraint it would become. */
  private nodeAsHit(hit: Hit, row: TreeRow): ClassHit {
    return {
      type: 'class',
      sourceSystem: hit.sourceSystem,
      sourceAcronym: row.acronym,
      termIri: row.iri,
      ...(row.links === undefined ? {} : { links: row.links }),
      termType: 'class',
      termLabel: row.label,
      obsolete: false,
      hasChildren: row.hasChildren,
      descendantCount: row.descendantCount,
      ...(row.definition === undefined ? {} : { definition: row.definition }),
    };
  }

  /**
   * Picks a term from the tree, and makes the tree about it.
   *
   * The panel used to stay rooted at the row the author searched into, on the grounds that the tree
   * is where the term was found. But the row is only where they started: an author who has walked
   * down to `anemia` is asking about anemia, and leaving the panel's children, counts and paging
   * addressed to `disease` left the subject of the panel and the subject of the selection as two
   * different terms. Re-rooting keeps the ancestors above, so the way back is one click on the step
   * they came from and nothing is lost by moving.
   */
  protected async pickNode(hit: Hit, row: TreeRow): Promise<void> {
    const picked = this.nodeAsHit(hit, row);
    this.setPick(picked);
    // The re-rooted tree is this term's own, which may not have been read yet: the parent said
    // whether it has children, not what they are.
    await this.readHierarchy(picked);
    if (!this.state.active || this.picked() !== picked) return;
    // The tree is replaced while the term's own is read, and the pressed button goes with it, so
    // focus fell to the page. Unless the author has moved it since, it goes to the term picked,
    // which the tree is now about.
    afterNextRender(
      () => {
        if (!focusLost(this.host.nativeElement)) return;
        const root: ParentNode = this.host.nativeElement.shadowRoot ?? this.host.nativeElement;
        root.querySelector<HTMLElement>('.tree .node.self > .term')?.focus();
      },
      { injector: this.injector },
    );
  }

  /**
   * Which term the panel's tree is about: the one last clicked inside it, else the row's own.
   *
   * A row and a pick can name different sources — an author marks a row in NCIT and picks one in
   * DOID from a group — so the pick only takes over its own source's panel.
   */
  protected treeFocus(hit: Hit): Hit {
    const picked = this.picked();
    if (picked === null || picked.type !== 'class' || picked.sourceAcronym !== hit.sourceAcronym) {
      return hit;
    }
    if (hit.type !== 'class' && hit.type !== 'branch') {
      return hit;
    }
    return this.termIriOf(picked) === this.termIriOf(hit) ? hit : picked;
  }

  /**
   * Why the selection cannot be recorded, or null when it can.
   *
   * A pinned constraint names a term, a source and a release, and the store has to hold that term in
   * that release or the constraint resolves to nothing for everyone who reads it later. Stepping to
   * a release the term is missing from is a fair thing to do while looking — ICO's 2020 release
   * predates its import of MONDO — so the step is allowed and the recording is not.
   *
   * Only for a release the author pinned. An unpinned constraint records no release and is resolved
   * at publish time, so there is nothing here to be inconsistent with. A value set is held to its
   * release as a class or branch is. A value-set constraint pinned to a release without that value
   * set resolves to no values.
   */
  protected unrecordable(hit: Hit | null): Message | null {
    if (hit && !this.tabs().includes(hit.type)) return phrase('errors.typeNotEnabled');
    if (this.configurationError()) return this.configurationError();
    const vocabulary = this.vocabulary();
    if (hit && vocabulary && !vocabulary.has(hit.sourceAcronym)) return phrase('errors.outsideFieldVocabulary');
    if (hit && hit.type !== 'ontology' && !validIri('termIri' in hit ? hit.termIri : hit.termBaseIri)) {
      return phrase('errors.unusableAddress');
    }
    if (hit === null || (hit.type !== 'class' && hit.type !== 'branch' && hit.type !== 'valueSet')) {
      return null;
    }
    if (this.following() === this.subjectKey(hit)) {
      return phrase('errors.checkingRelease');
    }
    if (!this.releaseOf(hit)) {
      return null;
    }
    const outcome = this.hierarchyOutcomeOf(hit);
    if (!outcome) return phrase('errors.checkingRelease');
    return outcome.kind === 'found' ? null : outcome.reason;
  }

  /** The same, for whatever is currently selected, which is what the bar is about. */
  protected selectionBlocked(): Message | null {
    const picked = this.picked();
    const kind = picked === null ? undefined : this.offeredKinds(picked)[0];
    return this.unrecordable(picked !== null && kind !== undefined ? this.asKind(kind, picked) : picked);
  }

  /**
   * What a term can be chosen as: the term alone, or it and everything under it.
   *
   * The kind the open tab lists comes first, wherever in the tree the term was picked. A term with
   * nothing under it is offered alone, unless the host takes branches only.
   */
  protected offeredKinds(hit: Hit): readonly TermKind[] {
    if (hit.type !== 'class' && hit.type !== 'branch') return [];
    const enabled = this.tabs();
    if (!enabled.includes('branch')) return ONLY_TERM;
    if (!enabled.includes('class')) return ONLY_BRANCH;
    if (!this.hasSubtypes(hit)) return ONLY_TERM;
    return this.activeTab() === 'branch' ? BRANCH_FIRST : TERM_FIRST;
  }

  private hasSubtypes(hit: ClassHit | BranchHit): boolean {
    return (
      (hit.type === 'branch' ? hit.descendantCount > 0 : hit.hasChildren || hit.descendantCount > 0) ||
      (this.hierarchyOf(hit)?.descendantCount ?? 0) > 0
    );
  }

  /** The words on the button that adds a term as `kind`. They name the kind only where there are two to choose from. */
  protected offerLabel(kind: TermKind): string {
    const both = this.tabs().includes('class') && this.tabs().includes('branch');
    return both ? (kind === 'branch' ? 'detail.selectBranch' : 'detail.selectTerm') : 'common.select';
  }

  /** What the button would allow, said in full for its title. */
  protected offerTitle(kind: TermKind, hit: Hit): string {
    const label = hit.type === 'branch' ? hit.termBaseLabel : hit.type === 'class' ? hit.termLabel : '';
    return this.localizer.t(kind === 'branch' ? 'detail.selectBranchTitle' : 'detail.selectTermTitle', { label });
  }

  /** The same term as the other kind of constraint. Any other result is returned as it is. */
  protected asKind(kind: TermKind, hit: Hit): Hit {
    if (kind === hit.type || (hit.type !== 'class' && hit.type !== 'branch')) return hit;
    const shared = {
      sourceSystem: hit.sourceSystem,
      sourceAcronym: hit.sourceAcronym,
      obsolete: hit.obsolete,
      descendantCount: this.hierarchyOf(hit)?.descendantCount ?? hit.descendantCount,
      ...(hit.links === undefined ? {} : { links: hit.links }),
      ...(hit.names === undefined ? {} : { names: hit.names }),
    };
    return hit.type === 'class'
      ? { ...shared, type: 'branch', termBaseIri: hit.termIri, termBaseLabel: hit.termLabel }
      : {
          ...shared,
          type: 'class',
          termType: 'class',
          termIri: hit.termBaseIri,
          termLabel: hit.termBaseLabel,
          hasChildren: this.hasSubtypes(hit),
        };
  }

  protected isPicked(row: TreeRow): boolean {
    const picked = this.picked();
    return (
      picked !== null && picked.type === 'class' && picked.termIri === row.iri && picked.sourceAcronym === row.acronym
    );
  }

  /** The term of the open tree that focus last stood on, which Tab comes back to. */
  protected readonly treeStop = signal<string | null>(null);

  /** The one term of a tree that Tab stops at: where focus was, else the term picked, else the row's own. */
  protected treeStopOf(rows: readonly TreeRow[]): string | undefined {
    const last = this.treeStop();
    const stop =
      rows.find((row) => row.key === last) ??
      rows.find((row) => this.isPicked(row)) ??
      rows.find((row) => row.self) ??
      rows[0];
    return stop?.key;
  }

  protected treeKey(event: KeyboardEvent, row: TreeRow): void {
    moveInTree(event, () => void this.toggleNode(row.acronym, row.iri));
  }

  /** Chooses a term reached by browsing rather than by searching. */
  protected chooseNode(hit: Hit, row: TreeRow): void {
    if (this.staleAnswer()) return;
    const term = this.nodeAsHit(hit, row);
    const kind = this.offeredKinds(term)[0];
    const node = kind === undefined ? term : this.asKind(kind, term);
    // A double-click arrives while its first click is still reading the term at a pinned release,
    // and a term there is recorded only once that read finds it. It waits for the read rather than
    // being refused as still checking, which did nothing an author could see.
    if (this.releaseOf(node) && this.hierarchyOutcomeOf(node) === undefined) {
      const asked = this.treeQuestion(node.sourceAcronym);
      void this.readHierarchy(term).then(() => {
        if (this.state.active && this.treeQuestion(node.sourceAcronym) === asked) this.choose(node);
      });
      return;
    }
    this.choose(node);
  }

  /** How many releases this ontology has, when it has more than the one on the row. */
  protected versionCount(acronym: string): number | undefined {
    if (this.selectionMode() === 'term') return undefined;
    const source = this.sourceByAcronym(acronym);
    const count = source?.versionCount ?? 1;
    return source?.pinnable === true && count > 1 ? count : undefined;
  }

  /**
   * The release a pick of this row records, or undefined for the latest.
   *
   * A property names the release it was read at. A source the host or the field pins is read at that
   * pin. Otherwise the release is the one the author stepped to, if any. The date and declared
   * version go with the hash wherever the picker knows them, so the same pick records the same
   * release whether it is applied from the table or chosen directly.
   */
  private pinOf(hit: Hit): VersionInfo | undefined {
    if (isUnversioned(hit.sourceSystem)) return undefined;
    if (hit.type === 'property') {
      const read = this.propertyReleases().get(sourceKey(hit));
      return labelled(
        hit.versionId,
        read?.find((release) => release.id === hit.versionId),
      );
    }
    if (this.severalReleases().has(hit.sourceAcronym)) {
      const resolved = this.releaseOf(hit);
      if (resolved === undefined) return undefined;
      const served = this.sourceOf(hit)?.version;
      return labelled(resolved, served?.id === resolved ? served : undefined);
    }
    const fixed = this.effectiveSources().find(
      (source) => source.sourceAcronym === hit.sourceAcronym && sameSystem(source.sourceSystem, hit.sourceSystem),
    )?.version;
    if (fixed && fixed !== 'latest') {
      const served = this.sourceOf(hit)?.version;
      return labelled(fixed.id, served?.id === fixed.id ? served : undefined);
    }
    return this.pinned().get(hit.sourceAcronym);
  }

  protected choosePropertyRow(hit: PropertyHit): void {
    const picked = this.picked();
    this.choose(this.isMarked(hit) && picked?.type === 'property' ? picked : hit);
  }

  protected noteReleases(source: SourceRef, releases: readonly VersionInfo[]): void {
    this.propertyReleases.update((held) => boundedSet(held, sourceKey(source), releases));
  }

  protected choose(hit: Hit): void {
    // Refused rather than emitted: the bar already says why, so a double-click that does nothing is
    // explained on screen rather than being a control that silently misbehaves.
    if (
      !this.state.active ||
      this.staleAnswer() ||
      this.validationReport().some((issue) => issue.code === 'shape') ||
      this.unrecordable(hit) !== null
    ) {
      return;
    }
    // A default value names a term, not a release, so a term chosen for one carries none.
    const version = hit.type !== 'property' && this.selectionMode() === 'term' ? undefined : this.pinOf(hit);
    if (!this.tableMode()) {
      this.recordHitSelection(hit);
      const source = this.sourceOf(hit);
      this.selected.emit(
        plainCopy({
          ...hit,
          ...(source?.sourceName === undefined ? {} : { sourceName: source.sourceName }),
          ...(source?.sourceIri === undefined ? {} : { sourceIri: source.sourceIri }),
          ...(version === undefined ? {} : { version }),
        }),
      );
      return;
    }
    this.selectionProblem.set(null);
    const source = this.sourceOf(hit);
    const config = toControlledTermConfig({
      ...hit,
      version,
      sourceName: this.recordedName(hit),
      sourceIri: source?.sourceIri,
    });
    if (this.draft().constraints.some((c) => c && constraintIdentity(c) === constraintIdentity(config))) {
      this.selectionProblem.set(phrase('errors.alreadyInTable'));
      return;
    }
    // After the check above: a full table that already holds the choice has nothing to remove for it.
    const maximum = this.maximumTerms();
    if (maximum !== undefined && this.draft().constraints.length >= maximum) {
      this.selectionProblem.set(phrase(countKey(this.limitKey('tooManyToAdd'), maximum), { maximum }));
      return;
    }
    this.recordHitSelection(hit);
    this.addedHere.update((added) => new Set(added).add(this.subjectKey(hit)));
    if (hit.type === 'class' && hit.obsolete) {
      this.notePickedObsolete(this.obsoleteKeysOf(hit));
      if (version?.id) void this.checkObsoleteAt(hit, version.id);
    }
    this.editDraft((d) => ({
      ...d,
      constraints: [...d.constraints, config],
    }));
    this.announcement.set([passage(this.localizer.t('table.added', { label: this.constraintLabel(config) }))]);
    this.showAdded();
  }

  /** Scrolls the table to the row just added, which joins it at the end and below the fold of a long one. */
  private showAdded(): void {
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot ?? this.host.nativeElement;
        const table = root.querySelector('cetp-constraint-table .constraint-set');
        const row = [...(table?.querySelectorAll('.constraint-toggle') ?? [])].at(-1)?.closest('tr');
        if (!table || !row) return;
        table.scrollTop += Math.max(0, row.getBoundingClientRect().bottom - table.getBoundingClientRect().bottom);
      },
      { injector: this.injector },
    );
  }

  private notePickedObsolete(keys: readonly string[]): void {
    this.pickedObsolete.update((seen) => new Set([...seen, ...keys]));
  }

  /**
   * Warns about a term added at an older release where that release calls it obsolete too.
   *
   * The search says what the current release says. A term retired since is live in the release the
   * constraint names, so that release is asked. An unanswered question leaves the row without a
   * warning until its details open, which ask the same.
   */
  private async checkObsoleteAt(hit: ClassHit, release: string): Promise<void> {
    const key = scopedTermKey(hit.sourceSystem, hit.sourceAcronym, release, hit.termIri);
    if (this.pickedObsolete().has(key)) return;
    const record = await readClassRecord(this.client, hit, hit.termIri, release).catch(() => null);
    if (record?.hit?.obsolete === true && this.state.active) this.notePickedObsolete([key]);
  }

  /** Shadow-logs a committed class, branch, or ontology pick together with its shown position. */
  private recordHitSelection(hit: Hit): void {
    if (this.disableSelectionTelemetry() || typeof this.client.recordSelection !== 'function') return;
    const query = trimmedQuery(this.text());
    if (query.length === 0) return;
    const narrowed = this.narrowedTo().length > 0 || this.effectiveSources().length > 0 || this.fieldScope() !== null;
    const authority = this.sourceOf(hit)?.authority;
    const key = sourceKey(hit);
    if (hit.type === 'class') {
      const groups = this.labelGroups();
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g]!;
        const rank = group.hits.findIndex((h) => sourceKey(h) === key && h.termIri === hit.termIri);
        if (rank >= 0) {
          this.client.recordSelection({
            query,
            surface: 'termFold',
            ...(authority === undefined ? {} : { authority }),
            sourceAcronym: hit.sourceAcronym,
            termIri: hit.termIri,
            shownRank: rank,
            foldSize: group.hits.length,
            offset: Math.floor(g / PAGE_SIZE) * PAGE_SIZE,
            narrowed,
            sessionId: this.telemetrySessionId(),
          });
          return;
        }
      }
      return;
    }
    if (hit.type === 'branch') {
      const groups = this.branchGroups();
      for (let g = 0; g < groups.length; g++) {
        const group = groups[g]!;
        const rank = group.hits.findIndex((h) => sourceKey(h) === key && h.termBaseIri === hit.termBaseIri);
        if (rank >= 0) {
          this.client.recordSelection({
            query,
            surface: 'branchFold',
            ...(authority === undefined ? {} : { authority }),
            sourceAcronym: hit.sourceAcronym,
            termIri: hit.termBaseIri,
            shownRank: rank,
            foldSize: group.hits.length,
            offset: Math.floor(g / PAGE_SIZE) * PAGE_SIZE,
            narrowed,
            sessionId: this.telemetrySessionId(),
          });
          return;
        }
      }
      return;
    }
    if (hit.type === 'ontology') {
      const rows = this.ontologies();
      const rank = rows.findIndex((h) => sourceKey(h) === key);
      if (rank >= 0) {
        this.client.recordSelection({
          query,
          surface: 'ontologyTab',
          ...(authority === undefined ? {} : { authority }),
          sourceAcronym: hit.sourceAcronym,
          shownRank: rank,
          foldSize: rows.length,
          offset: Math.floor(rank / PAGE_SIZE) * PAGE_SIZE,
          narrowed,
          sessionId: this.telemetrySessionId(),
        });
      }
    }
  }

  /** Shadow-logs newly applied narrowing-panel ontology choices together with their candidate rank. */
  private recordNarrowingSelections(added: readonly SourceRef[], wasNarrowed: boolean): void {
    if (this.disableSelectionTelemetry() || typeof this.client.recordSelection !== 'function') return;
    const query = trimmedQuery(this.text());
    if (query.length === 0) return;
    for (const source of added) {
      const position = this.draftPositions.get(sourceKey(source));
      if (!position || position.query !== query || position.sessionId !== this.telemetrySessionId()) continue;
      const { rank, size, authority } = position;
      this.client.recordSelection({
        query,
        surface: 'narrowingPanel',
        ...(authority === undefined ? {} : { authority }),
        sourceAcronym: source.sourceAcronym,
        shownRank: rank,
        foldSize: size,
        offset: Math.floor(rank / NARROWING_PAGE) * NARROWING_PAGE,
        narrowed: wasNarrowed || position.restricted,
        sessionId: this.telemetrySessionId(),
      });
    }
  }

  protected onCancel(): void {
    this.cancelled.emit();
  }
}
