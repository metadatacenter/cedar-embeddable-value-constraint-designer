import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  EnvironmentInjector,
  EventEmitter,
  inject,
  Injector,
  Input,
  Output,
  signal,
  untracked,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TranslatePipe } from '@ngx-translate/core';
import {
  DurationPolicy,
  DurationRules,
  durationComponentUnits,
  JsonSourcePolicy,
  RegexChecks,
  sameIri,
  TemporalDefaultPolicy,
} from 'cedar-model-typescript-library';
import {
  CevcdArtifactVerdict,
  CevcdConfig,
  CevcdHostFinding,
  CevcdJsonObject,
  CevcdLanguage,
  CevcdLoadOptions,
  CevcdValidationIssue,
  CevcdValidationReport,
  CevcdValueConstraintFamily,
  CevcdValueConstraintSummary,
} from '../cevcd-public-api';
import { CedarEmbeddableTermPicker } from '../cedar-embeddable-term-picker';
import { FontRegistrar } from '../font-registrar/font-registrar';
import { countKey, languageOf, Localizer, provideLocalization } from '../i18n/localization';
import { Icon } from '../icon';
import {
  answerRegistry,
  constraintAcronym,
  constraintKind,
  constraintLabel,
  constraintUri,
  definedByTheList,
  servedAcronym,
} from '../search/constraint-presentation';
import type { ControlledTermConfig, ControlledTermSet } from '../search/constraint-set';
import { ConstraintTableComponent, type ConstraintRowDetail } from '../search/constraint-table';
import { sourceSystemLabel } from '../search/source-key';
import { validateConstraints } from '../search/constraint-validation';
import { plainCopy } from '../search/plain-copy';
import type { SearchKind, VersionInfo } from '../search/search-types';
import { serverBase } from '../search/server-base';
import { DiscardQuestionComponent } from './controls/discard-question.component';
import { DurationInputComponent, durationUnits } from './controls/duration-input.component';
import { TemporalRulesComponent } from './controls/temporal-rules.component';
import { WholeNumberInputDirective } from './controls/whole-number-input.directive';
import { WrappingNameDirective } from './controls/wrapping-name.directive';
import { ExpansionPreviewState, type PreviewSource } from './expansion/expansion-preview';
import { ExpansionPreviewComponent } from './expansion/expansion-preview.component';
import { type Expander, expansionRules, fileStem, statelessExpander } from './expansion/value-constraint-expansion';
import { type DiffTarget, VersionDiffState } from './expansion/version-diff';
import { VersionDiffComponent } from './expansion/version-diff.component';
import {
  annotationProblems,
  buildValueConstraint,
  codedRulesArtifact,
  compositionError,
  defaultGranularityForTemporal,
  draftComposes,
  draftExcludes,
  draftHasRules,
  draftHasValues,
  type IntersectionGroupDraft,
  liftOntologyExclusions,
  draftFingerprint,
  FindingTarget,
  locateFinding,
  newValueConstraintDraft,
  NUMERIC_TYPES,
  readValueConstraint,
  referenceError,
  referenceKey,
  resetDraftRulesForFamily,
  ruleFailure,
  ruleProblems,
  TemporalDatatype,
  TemporalGranularity,
  validateValueConstraintArtifact,
  ValueConstraintAnnotation,
  ValueConstraintDraft,
  ValueConstraintFamilyId,
  type ValueConstraintReferenceDraft,
  valueConstraintToJson,
} from './model/value-constraint-draft';
import { publicationStatusLabel } from './publication-status';
import {
  cachedReferenceOutcome,
  type IdentifiedReference,
  needsIdentity,
  readReferenceOutcome,
  referenceCacheKey,
  type ReferenceLoader,
  type ReferenceOutcome,
} from './reference-identity';

type VcTab = 'rules' | 'preview' | 'annotations' | 'metadata' | 'version';

const TABS: readonly VcTab[] = ['rules', 'annotations', 'metadata', 'version'];
/** A controlled-term value constraint also previews the terms it admits, beside the rules that admit them. */
const IRI_TABS: readonly VcTab[] = ['rules', 'preview', 'annotations', 'metadata', 'version'];
const FAMILIES: readonly ValueConstraintFamilyId[] = ['iri', 'text', 'numeric', 'temporal', 'duration', 'boolean'];
const CONTROLLED_TERM_TYPES: readonly SearchKind[] = ['class', 'branch', 'ontology'];

/** The settings edited in the header card, which stays in view above every tab. */
const HEADER_SETTINGS: ReadonlySet<string> = new Set(['name', 'description']);

/** The translation key of each setting's label, as an issue names it. */
const SETTING_LABELS: Readonly<Record<string, string>> = {
  name: 'valueConstraint.name',
  rules: 'valueConstraint.tabs.rules',
  annotations: 'valueConstraint.tabs.annotations',
  controlledTerms: 'valueConstraint.families.iri',
  composition: 'valueConstraint.tabs.rules',
  exclude: 'valueConstraint.composition.exclude.heading',
  minLength: 'fieldSettings.text.minLength',
  maxLength: 'fieldSettings.text.maxLength',
  regex: 'fieldSettings.text.regex',
  datatype: 'fieldSettings.numeric.datatype',
  minValue: 'fieldSettings.numeric.min',
  maxValue: 'fieldSettings.numeric.max',
  decimalPlaces: 'fieldSettings.numeric.decimalPlaces',
  unit: 'fieldSettings.numeric.unit',
  temporalType: 'fieldSettings.temporal.type',
  granularity: 'fieldSettings.temporal.precision',
  timezoneEnabled: 'fieldSettings.temporal.showTimezone',
  coarsestGranularity: 'fieldSettings.duration.coarsestGranularity',
  finestGranularity: 'fieldSettings.duration.finestGranularity',
  schemaIdentifier: 'valueConstraint.metadata.identifier',
  language: 'valueConstraint.metadata.language',
};

/** The three controls edited by the temporal rules component. */
const TEMPORAL_SETTINGS: readonly string[] = ['temporalType', 'granularity', 'timezoneEnabled'];

/** The translation keys of each temporal datatype's name and of the ISO 8601 shape its values take. */
const TEMPORAL_KEYS: Readonly<Record<TemporalDatatype, { readonly type: string; readonly shape: string }>> = {
  'xsd:date': { type: 'fieldTypes.date.label', shape: 'valueConstraint.readOnly.temporalShape.date' },
  'xsd:time': { type: 'fieldTypes.time.label', shape: 'valueConstraint.readOnly.temporalShape.time' },
  'xsd:dateTime': { type: 'fieldTypes.dateTime.label', shape: 'valueConstraint.readOnly.temporalShape.dateTime' },
};

/**
 * A duration bound as read-only mode shows it: the ISO 8601 literal, and the same amount in words
 * when the literal can be expressed exactly in the units the constraint permits.
 */
interface DurationBoundView {
  readonly literal: string;
  readonly readable: string | null;
}

/** Which list a composition edit applies to: `values` or the top-level `exclude`. */
type CompositionScope = 'include' | 'exclude';

/**
 * Where a chosen reference or set of terms goes: a scope's top-level list, or one of its
 * intersection groups, counted from 0.
 */
interface CompositionTarget {
  readonly scope: CompositionScope;
  readonly group: number | null;
}

/** Why a search result cannot be referenced, as the last segment of its translation key. */
type UnavailableReason = 'selfReference' | 'notPublished' | 'notCoded' | 'duplicate';

/** One search result as the reference dialog offers it. */
interface ReferenceCandidate {
  readonly summary: CevcdValueConstraintSummary;
  readonly unavailable: UnavailableReason | null;
}

type ReferenceSearchState = 'idle' | 'searching' | 'failed' | 'done';

/**
 * The source and release an excluded term states, read from the term alone.
 *
 * The server checks an exclusion against the named source and release, so two exclusions can share
 * a label and differ only there. Nothing is looked up, and a part the term does not state is null.
 */
export interface ExcludedTermSource {
  /** The term's IRI, where it differs from the label shown for the term. */
  readonly termIri: string | null;
  readonly acronym: string | null;
  /** The source system as the constraint table writes it. An unnamed system is BioPortal. */
  readonly system: string;
  readonly ontologyName: string | null;
  /** The source's own IRI, where the term states one. */
  readonly sourceIri: string | null;
  /** The pinned release, or null for the latest release the terminology server serves. */
  readonly release: {
    readonly id: string;
    readonly declaredVersion: string | null;
    readonly effectiveDate: string | null;
  } | null;
}

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function excludedTermSource(term: ControlledTermConfig): ExcludedTermSource {
  const label = constraintLabel(term);
  const stated = trimmed(constraintAcronym(term));
  const acronym = servedAcronym(stated);
  // A legacy class may store its source as a display string, such as "Human Disease Ontology (DOID)".
  const named = trimmed(term.ontologyName);
  const legacyName = stated && stated !== acronym && !stated.includes('/') ? stated : '';
  const ontologyName = named && named !== acronym ? named : legacyName;
  // An ontology names no term, and its identifier is its acronym or address.
  const termIri = term.sourceType === 'ontology' ? '' : trimmed(constraintUri(term));
  const version = term.version;
  const pinned = version && typeof version.id === 'string' && version.id.trim() !== '' ? version : null;
  return {
    termIri: termIri && termIri !== label ? termIri : null,
    acronym: acronym || null,
    system: sourceSystemLabel(trimmed(term.sourceSystem) || null),
    ontologyName: ontologyName && ontologyName !== label ? ontologyName : null,
    sourceIri: trimmed(term.iri) || null,
    release: pinned
      ? {
          id: pinned.id,
          declaredVersion: trimmed(pinned.declaredVersion) || null,
          effectiveDate: trimmed(pinned.effectiveDate) || null,
        }
      : null,
  };
}

/** One labelled fact an excluded term's expanded row states. */
export type ExcludedTermDetail = ConstraintRowDetail;

/** An excluded term's row: its labelled source and release, and the name its Remove control reads. */
export interface ExcludedTermView {
  readonly details: readonly ExcludedTermDetail[];
  readonly removeLabel: string;
}

/**
 * Excluded terms as the constraint table takes them. Each list holds one entry per term, in the
 * order of the terms.
 */
export interface ExcludedTermTable {
  readonly set: ControlledTermSet;
  /** Each term's pinned release, whose identifier the collapsed row abbreviates. */
  readonly versions: readonly (VersionInfo | undefined)[];
  /** The facts each expanded row states. */
  readonly details: readonly (readonly ExcludedTermDetail[])[];
  readonly removeLabels: readonly string[];
}

/**
 * A stretch of an excluded intersection group's operands, in the group's order: consecutive terms,
 * which share one constraint table, or one referenced value constraint.
 */
export type ExcludedOperandRun =
  | { readonly kind: 'terms'; readonly table: ExcludedTermTable }
  | { readonly kind: 'reference'; readonly reference: ValueConstraintReferenceDraft };

/** Stable identity token per host callback, so replacing a config callback invalidates preview state. */
const callbackIds = new WeakMap<(...args: never[]) => unknown, number>();
let nextCallbackId = 1;
function callbackIdentity(fn: (...args: never[]) => unknown): number {
  let id = callbackIds.get(fn);
  if (id === undefined) {
    id = nextCallbackId++;
    callbackIds.set(fn, id);
  }
  return id;
}
@Component({
  selector: 'cevcd-designer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  imports: [
    FontRegistrar,
    Icon,
    CedarEmbeddableTermPicker,
    ConstraintTableComponent,
    DiscardQuestionComponent,
    DurationInputComponent,
    TemporalRulesComponent,
    WholeNumberInputDirective,
    WrappingNameDirective,
    TranslatePipe,
    NgTemplateOutlet,
    ExpansionPreviewComponent,
    VersionDiffComponent,
  ],
  viewProviders: [provideLocalization()],
  host: {
    '[class.cevcd-read-only]': 'locked()',
    '[class.cevcd-preview-mode]': 'previewMode()',
  },
  styleUrls: ['./cedar-embeddable-value-constraint-designer.element.scss'],
  templateUrl: './cedar-embeddable-value-constraint-designer.element.html',
})
export class CedarEmbeddableValueConstraintDesignerElementComponent {
  private readonly localizer = inject(Localizer);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly families = FAMILIES;
  readonly controlledTermTypes = CONTROLLED_TERM_TYPES;
  readonly numericTypes = NUMERIC_TYPES;
  readonly durationUnits = durationUnits;
  readonly durationEndpoints = ['coarsestGranularity', 'finestGranularity'] as const;
  readonly publicationStatusLabel = publicationStatusLabel;
  readonly terminologyBaseUrl = signal<string | null>(null);
  readonly previewMode = signal(false);

  readonly draft = signal<ValueConstraintDraft>(newValueConstraintDraft('iri'));
  private readonly baseline = signal<string>(draftFingerprint(newValueConstraintDraft('iri')));
  private readonly baselineCodedJson = signal<string | null>(null);
  private readonly hostReadOnly = signal(false);
  private readonly hostFindings = signal<CevcdHostFinding[]>([]);
  readonly nameTouched = signal(false);
  readonly controlledTermsTouched = signal(false);
  /** The text or numeric rule control actively being typed into, whose inline errors wait briefly for typing to pause or blur. */
  private readonly focusedSetting = signal<string | null>(null);
  private readonly deferredSetting = signal<string | null>(null);
  private deferredSettingTimer: ReturnType<typeof setTimeout> | null = null;
  readonly activeTab = signal<VcTab>('rules');
  readonly pendingFamilySwitch = signal<ValueConstraintFamilyId | null>(null);
  readonly durationDrafts = signal<Partial<Record<'minValue' | 'maxValue', string>>>({});
  /**
   * The constraint set the inline picker last reported while it holds an edit the model cannot
   * take, such as a branch depth cleared to nothing. Kept apart from the draft, which holds only
   * a set the model can write, and given back to the picker so the edit survives a change of tab.
   */
  readonly invalidTermSet = signal<ControlledTermSet | null>(null);

  /** The tabs the draft's type offers. Only a controlled-term value constraint has a Preview tab. */
  readonly tabs = computed<readonly VcTab[]>(() => this.tabsFor(this.draft()));

  /** The host's expansion of a controlled-term draft, when it offers one. */
  readonly expandValueConstraint = signal<CevcdConfig['expandValueConstraint'] | null>(null);
  /** The host's comparison of two saved revisions, when it offers one. */
  readonly diffValueConstraints = signal<CevcdConfig['diffValueConstraints'] | null>(null);

  /** The host's search over published value constraints, when it offers one. */
  readonly searchValueConstraints = signal<CevcdConfig['searchValueConstraints'] | null>(null);
  /** The host's reading of a referenced revision's name, description and status, when it offers one. */
  readonly loadValueConstraint = signal<ReferenceLoader | null>(null);
  /** The host's means of opening a referenced value constraint, when it offers one. */
  readonly openValueConstraint = signal<NonNullable<CevcdConfig['openValueConstraint']> | null>(null);
  /** Notify views when the loader cache changes without keeping a second history of its answers. */
  private readonly identityRevision = signal(0);
  /** The revisions this designer is waiting on, so that it waits on each once. */
  private readonly identityRequests = new Set<string>();
  /** Advances when the loader changes or the designer goes, so an answer for the old one is ignored. */
  private identityRun = 0;
  /** Whether the Exclude section is open. It opens by itself for a draft that excludes anything. */
  readonly excludeExpanded = signal(false);
  /** Where the reference dialog's choice goes, while the dialog is open. */
  readonly referenceTarget = signal<CompositionTarget | null>(null);
  readonly referenceQuery = signal('');
  readonly referenceSearchState = signal<ReferenceSearchState>('idle');
  readonly referenceResults = signal<readonly ReferenceCandidate[]>([]);
  readonly referenceNextCursor = signal<string | null>(null);
  readonly referenceLoadingMore = signal(false);
  readonly referenceLoadMoreFailed = signal(false);
  readonly manualReferenceId = signal('');
  readonly manualReferenceVersion = signal('');
  /** The translation key of the reference dialog's message about the reference it was given. */
  readonly referenceErrorKey = signal<string | null>(null);
  /** Where the term dialog's chosen terms go, while the dialog is open. */
  readonly termTarget = signal<CompositionTarget | null>(null);
  /** The terms the term dialog opens on: those its target already holds. */
  readonly termDialogSet = signal<ControlledTermSet>({ constraints: [], actions: [] });
  /** The intersection group the author has just added, removed again if they choose no terms for it. */
  private newGroup: number | null = null;
  private referenceSearchRun = 0;
  private referenceSearchTimer: ReturnType<typeof setTimeout> | null = null;
  private referenceSearchController: AbortController | null = null;

  readonly constraintKind = constraintKind;
  readonly constraintLabel = constraintLabel;
  readonly referenceKey = referenceKey;
  readonly composes = computed(() => draftComposes(this.draft()));
  readonly excludes = computed(() => draftExcludes(this.draft()));
  /** The directly excluded terms as the constraint table shows them, in the order of `exclude.terms`. */
  readonly excludedTermsTable = computed(() => this.excludedTermTable(this.draft().exclude.terms));
  /** Each excluded intersection group's operands as runs, in the group's order. */
  readonly excludedGroupRuns = computed(() =>
    this.draft().exclude.intersections.map((group) => this.excludedOperandRuns(group)),
  );

  /** The control that asked to switch the value constraint type, which focus returns to. */
  private switchInvoker: HTMLElement | null = null;
  /** The control that opened the reference or term composition dialog, which focus returns to. */
  private dialogInvoker: HTMLElement | null = null;

  private readonly switchDialog = viewChild<ElementRef<HTMLDialogElement>>('switchDialog');
  private readonly referenceDialog = viewChild<ElementRef<HTMLDialogElement>>('referenceDialog');
  private readonly termDialog = viewChild<ElementRef<HTMLDialogElement>>('termDialog');
  private readonly termDialogPicker = viewChild<CedarEmbeddableTermPicker>('termDialogPicker');
  /** Whether the term dialog is asking if the edits that have not been applied may go. */
  readonly discardingTerms = signal(false);

  readonly locked = computed(() => this.hostReadOnly() || this.draft().status === 'bibo:published');

  readonly temporalDatatype = computed<TemporalDatatype>(() => {
    const dt = this.draft().datatype;
    return dt === 'xsd:date' || dt === 'xsd:time' || dt === 'xsd:dateTime' ? dt : 'xsd:date';
  });

  readonly temporalKeys = computed(() => TEMPORAL_KEYS[this.temporalDatatype()]);

  /** A timezone applies only to a time of day, so a date or a day-granular date and time has none. */
  readonly timezoneApplies = computed(
    () => this.temporalDatatype() !== 'xsd:date' && this.draft().granularity !== 'day',
  );

  /**
   * Whether the draft sets any rule its family leaves optional. Read-only mode lists only the rules
   * that are set, and says so when there are none. Temporal and Boolean constraints always state
   * their whole rule, so they count as set.
   */
  readonly setsOptionalRules = computed(() => {
    const current = this.draft();
    switch (current.family) {
      case 'text':
        return current.minLength !== null || current.maxLength !== null || current.regex !== '';
      case 'numeric':
        return (
          current.minValue.trim() !== '' ||
          current.maxValue.trim() !== '' ||
          current.decimalPlaces !== null ||
          current.unit.trim() !== ''
        );
      case 'duration':
        return (
          current.coarsestGranularity !== null ||
          current.finestGranularity !== null ||
          current.durationMin !== null ||
          current.durationMax !== null
        );
      default:
        return true;
    }
  });

  /** The lines a regular expression spans, so one written over several lines shows each of them. */
  readonly regexRows = computed(() => Math.max(1, this.draft().regex.split('\n').length));

  readonly durationBounds = computed(() => {
    const current = this.draft();
    const rules: DurationRules = {
      coarsestGranularity: current.coarsestGranularity,
      finestGranularity: current.finestGranularity,
    };
    const view = (literal: string | null): DurationBoundView | null =>
      literal ? { literal, readable: this.readableDuration(literal, rules) } : null;
    return { minValue: view(current.durationMin), maxValue: view(current.durationMax) };
  });

  /** The constraint set the inline picker edits: its own invalid edit while it holds one, else the draft's. */
  readonly pickerConstraintSet = computed(() => this.invalidTermSet() ?? this.draft().controlledTermSet);

  /** Whether the author has typed input that is not yet in the draft, and would be lost with it. */
  private readonly hasPendingInput = computed(
    () => Object.keys(this.durationDrafts()).length > 0 || this.invalidTermSet() !== null,
  );

  /** Whether the draft differs from its last loaded/created baseline or holds unparsed pending input. */
  private readonly dirty = computed(() => draftFingerprint(this.draft()) !== this.baseline() || this.hasPendingInput());

  // As in CED, a pattern runs in the model's worker. Replacing the pattern or the family
  // retires the old check, so a late answer cannot change the next draft.
  private readonly regexRevision = signal(0);
  private readonly regex = new RegexChecks(() => this.regexRevision.update((value) => value + 1));

  readonly internalValidation = computed<CevcdValidationReport>(() => {
    const current = this.draft();
    const issues: CevcdValidationIssue[] = [];
    const add = (
      setting: string,
      tab: string,
      code: string,
      message: string,
      source: CevcdValidationIssue['source'],
      shown: boolean,
    ) =>
      issues.push({
        nodeId: 0,
        path: [],
        label: this.settingLabel(setting, current),
        setting,
        tab,
        code,
        message,
        severity: 'error',
        source,
        shown,
      });

    const nameBlank = !current.name.trim();
    if (nameBlank) {
      add(
        'name',
        'rules',
        'nameRequired',
        this.localizer.t('valueConstraint.errors.nameRequired'),
        'model',
        this.nameTouched(),
      );
    }

    const durDrafts = this.durationDrafts();
    for (const bound of ['minValue', 'maxValue'] as const) {
      if (durDrafts[bound] !== undefined) {
        add(bound, 'rules', 'invalidDuration', this.localizer.t('fieldSettings.duration.invalid'), 'draft', true);
      }
    }

    const iri = current.family === 'iri';
    if (iri && this.invalidTermSet() !== null) {
      add(
        'controlledTerms',
        'rules',
        'invalidControlledTerms',
        this.localizer.t('valueConstraint.errors.invalidControlledTerms'),
        'draft',
        true,
      );
    } else if (iri && !draftHasValues(current)) {
      add(
        'controlledTerms',
        'rules',
        'emptyControlledTerms',
        this.localizer.t('valueConstraint.errors.emptyControlledTerms'),
        'model',
        this.controlledTermsTouched() || this.dirty(),
      );
    }

    if (iri) {
      const compErr = compositionError(current);
      if (compErr) {
        add('composition', 'rules', 'invalidComposition', this.localizer.t(compErr), 'model', true);
      }
    }

    for (const problem of annotationProblems(current.annotations)) {
      add(
        `annotation-${problem.index}-${problem.control}`,
        'annotations',
        problem.key.slice(problem.key.indexOf('.') + 1),
        this.localizer.t(problem.key),
        'model',
        true,
      );
    }

    const deferred = this.deferredSetting();
    for (const problem of ruleProblems(current)) {
      add(
        problem.setting,
        'rules',
        'invalidRules',
        this.localizer.t(problem.key),
        'model',
        deferred !== problem.setting,
      );
    }

    this.regexRevision();
    const pattern = this.regex.run(() =>
      current.family === 'text' && current.regex !== '' ? RegexChecks.inspect(current.regex) : 'valid',
    );
    if (pattern === 'invalid') {
      add(
        'regex',
        'rules',
        'invalidRules',
        this.localizer.t('valueConstraint.errors.regex'),
        'model',
        deferred !== 'regex',
      );
    } else if (pattern !== 'valid' && pattern !== 'match' && pattern !== 'pending') {
      add(
        'regex',
        'rules',
        'patternEvaluation',
        this.localizer.t('valueConstraint.errors.patternEvaluation'),
        'model',
        deferred !== 'regex',
      );
    }

    // The model makes the final decision on rules even when an unrelated annotation is incomplete.
    if (issues.every((issue) => issue.tab !== 'rules' || issue.setting === 'name')) {
      try {
        buildValueConstraint({
          ...current,
          name: nameBlank ? 'Placeholder' : current.name,
          annotations: [],
        });
      } catch (error: unknown) {
        if (error instanceof Error && error.message.startsWith('valueConstraint.composition.')) {
          add('composition', 'rules', 'invalidComposition', this.localizer.t(error.message), 'model', true);
        } else {
          const failure = ruleFailure(current, error);
          add(failure.setting, 'rules', 'invalidRules', this.localizer.t(failure.key), 'model', true);
        }
      }
    }

    for (const finding of this.hostFindings()) {
      const target = locateFinding(finding.location, current);
      issues.push({
        nodeId: 0,
        path: [],
        label: target ? this.settingLabel(target.setting, current) : this.localizer.t('valueConstraint.label'),
        setting: target?.setting ?? 'host',
        tab: target?.tab ?? 'rules',
        code: 'host',
        message: finding.message,
        severity: finding.severity,
        source: 'host',
        location: finding.location,
        unmapped: target === null,
        shown: true,
      });
    }

    const hasError = issues.some((issue) => issue.severity === 'error');
    const pendingValidation = pattern === 'pending';
    const valid = !hasError && !pendingValidation;
    return {
      valid,
      canSave: valid && !this.locked(),
      ...(pendingValidation ? { pendingValidation: true } : {}),
      issues,
    };
  });

  readonly shownIssues = computed(() => this.internalValidation().issues.filter((issue) => issue.shown));
  readonly shownErrors = computed(() => this.shownIssues().filter((issue) => issue.severity === 'error'));
  readonly shownWarnings = computed(() => this.shownIssues().filter((issue) => issue.severity === 'warning'));

  /** The message each control shows beneath it: the first shown error about it. */
  protected readonly fieldErrors = computed(() => {
    const errors = new Map<string, string>();
    for (const issue of this.shownErrors()) {
      if (!issue.unmapped && !errors.has(issue.setting)) errors.set(issue.setting, issue.message);
    }
    return errors;
  });

  /** The tabs holding a shown error at one of their controls. */
  private readonly tabErrors = computed(
    () =>
      new Set(
        this.shownErrors()
          .filter((issue) => !issue.unmapped && !HEADER_SETTINGS.has(issue.setting))
          .map((issue) => issue.tab),
      ),
  );

  /**
   * What the picker cannot say about the constraint set, shown beneath it. An edit the picker
   * refuses is described by the picker itself, so it is not said twice.
   */
  readonly controlledTermsError = computed(() => {
    const issue = this.shownErrors().find(
      (candidate) => candidate.setting === 'controlledTerms' && candidate.code !== 'invalidControlledTerms',
    );
    return issue?.message ?? null;
  });

  readonly temporalSettings = TEMPORAL_SETTINGS;

  @Input() set config(value: CevcdConfig | null) {
    this.terminologyBaseUrl.set(value?.terminologyBaseUrl ?? null);
    const preview = Boolean(value?.previewMode);
    this.previewMode.set(preview);
    if (preview) this.activeTab.set('rules');
    const search = value?.searchValueConstraints;
    this.searchValueConstraints.set(typeof search === 'function' ? search : null);
    const expand = value?.expandValueConstraint;
    this.expandValueConstraint.set(typeof expand === 'function' ? expand : null);
    const diff = value?.diffValueConstraints;
    this.diffValueConstraints.set(typeof diff === 'function' ? diff : null);
    const load = typeof value?.loadValueConstraint === 'function' ? value.loadValueConstraint : null;
    if (load !== untracked(this.loadValueConstraint)) {
      this.identityRun++;
      this.identityRequests.clear();
      this.loadValueConstraint.set(load);
    }
    const open = value?.openValueConstraint;
    this.openValueConstraint.set(typeof open === 'function' ? open : null);
  }

  /**
   * Lists the terms a draft admits: the host's expansion when it offers one, else the terminology
   * server's stateless expansion of the draft's coded rules, else nothing.
   */
  private readonly expander = computed<{
    readonly key: string;
    readonly host: boolean;
    readonly expand: Expander;
  } | null>(() => {
    const host = this.expandValueConstraint();
    if (host)
      return { key: `host:${callbackIdentity(host)}`, host: true, expand: (query, signal) => host(query, signal) };
    const base = serverBase(this.terminologyBaseUrl());
    return typeof base === 'string' ? { key: `base:${base}`, host: false, expand: statelessExpander(base) } : null;
  });

  /** Only the coded-rule slice of an IRI draft, so unrelated metadata edits skip re-serialization. */
  private readonly codedSlice = computed(
    () => {
      const current = this.draft();
      if (current.family !== 'iri') return null;
      return {
        id: current.id,
        controlledTermSet: current.controlledTermSet,
        references: current.references,
        intersections: current.intersections,
        exclude: current.exclude,
        valueOrder: current.valueOrder,
      };
    },
    {
      equal: (a, b) =>
        a === b ||
        (a !== null &&
          b !== null &&
          a.id === b.id &&
          a.controlledTermSet === b.controlledTermSet &&
          a.references === b.references &&
          a.intersections === b.intersections &&
          a.exclude === b.exclude &&
          a.valueOrder === b.valueOrder),
    },
  );

  /** Expansion rules derived from the coded slice alone, unaffected by invalid annotations or title edits. */
  private readonly codedExpansionRules = computed<{ readonly rules: CevcdJsonObject; readonly json: string } | null>(
    () => {
      const slice = this.codedSlice();
      if (!slice || this.invalidTermSet() !== null) return null;
      const rulesDraft: ValueConstraintDraft = { ...newValueConstraintDraft('iri'), ...slice };
      if (!draftHasValues(rulesDraft)) return null;
      try {
        const rules = expansionRules(codedRulesArtifact(rulesDraft));
        return rules ? { rules, json: JSON.stringify(rules) } : null;
      } catch {
        return null;
      }
    },
  );

  /** What the Preview tab expands, or why it cannot. Null for a value constraint that is not controlled-term. */
  readonly previewSource = computed<PreviewSource | null>(() => {
    const slice = this.codedSlice();
    if (!slice) return null;
    const expander = this.expander();
    if (!expander) return { blockedKey: 'valueConstraint.preview.notConfigured' };
    const coded = this.codedExpansionRules();
    if (!coded) return { blockedKey: 'valueConstraint.preview.invalidRules' };
    const current = this.draft();
    const lang = this.localizer.language();
    const unsavedChanges =
      current.id === null || this.invalidTermSet() !== null || coded.json !== this.baselineCodedJson();
    const hasReferences = this.allReferences(current).length > 0;
    // Keep the preview fresh across a draft save that preserves the same coded rules and version;
    // changing the rules, language, version, or expander still marks an open preview stale, and
    // saving a draft with references invalidates any pre-save preview against the saved revision.
    const key = expander.host
      ? JSON.stringify(
          hasReferences
            ? [coded.json, lang, expander.key, current.version, current.id, unsavedChanges]
            : [coded.json, lang, expander.key, current.version],
        )
      : JSON.stringify([coded.json, lang, expander.key]);
    return {
      key,
      query: { valueConstraints: coded.rules, id: current.id, version: current.version, unsavedChanges, lang },
      includeInactive: slice.controlledTermSet.includeInactive === true,
      expand: expander.expand,
      fileStem: fileStem(current.name),
    };
  });

  /** The Preview tab's pages, filter and downloads, kept across a change of tab. */
  readonly preview = new ExpansionPreviewState(this.previewSource);

  /** The Version tab's comparison with the previous version, kept across a change of tab. */
  readonly versionDiff = new VersionDiffState();

  /** The saved revision and previous version the Version tab can compare, when the host offers a comparison. */
  readonly diffTarget = computed<DiffTarget | null>(() => {
    const current = this.draft();
    const diff = this.diffValueConstraints();
    if (current.family !== 'iri' || !current.id || !current.previousVersion || !diff) return null;
    const lang = this.localizer.language();
    return {
      id: current.id,
      against: current.previousVersion,
      lang,
      diff,
    };
  });

  @Input()
  set language(value: string | null) {
    this.localizer.use(languageOf(value));
  }
  get language(): CevcdLanguage {
    return this.localizer.language();
  }

  @Input({ transform: booleanAttribute })
  set readOnly(value: boolean) {
    this.hostReadOnly.set(value);
    // A locked draft takes no switch of type, so a confirmation still open is withdrawn.
    if (value) {
      this.pendingFamilySwitch.set(null);
      this.switchInvoker = null;
      this.closeCompositionDialogs();
    }
  }
  get readOnly(): boolean {
    return this.hostReadOnly();
  }

  @Input() set artifact(source: object | string | null) {
    if (!source) return;
    try {
      this.loadArtifact(source);
    } catch (error: unknown) {
      console.error(
        '<cedar-embeddable-value-constraint-designer> could not read the value constraint it was given',
        error,
      );
    }
  }

  @Input() set validationFindings(findings: CevcdHostFinding[]) {
    this.hostFindings.set(Array.isArray(findings) ? JsonSourcePolicy.clone(findings) : []);
  }

  readonly loadArtifact = (source: object | string, options?: CevcdLoadOptions): void => {
    const previousId = this.draft().id;
    const parsed = readValueConstraint(source);
    const keepTab =
      options?.preserveView && this.tabsFor(parsed).includes(this.activeTab()) ? this.activeTab() : 'rules';
    // A reload that keeps the view keeps the preview for the same artifact, which turns stale if
    // the rules or version changed. Loading a different persisted artifact always starts fresh.
    const switchedArtifact = previousId !== null && previousId !== parsed.id;
    if (
      !options?.preserveView ||
      parsed.family !== 'iri' ||
      switchedArtifact ||
      this.preview.page()?.status === 'unavailable'
    ) {
      this.preview.reset();
    }
    if (!options?.preserveView) this.versionDiff.reset();
    this.draft.set(parsed);
    this.baseline.set(draftFingerprint(parsed));
    this.baselineCodedJson.set(this.codedJsonFor(parsed));
    this.durationDrafts.set({});
    this.invalidTermSet.set(null);
    this.hostFindings.set([]);
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
    this.clearDeferredSetting();
    this.focusedSetting.set(null);
    this.pendingFamilySwitch.set(null);
    this.closeCompositionDialogs();
    this.excludeExpanded.set(draftExcludes(parsed));
    this.activeTab.set(keepTab);
  };

  readonly newArtifact = (family?: CevcdValueConstraintFamily): void => {
    const next = newValueConstraintDraft(family ?? 'iri');
    this.preview.reset();
    this.versionDiff.reset();
    this.draft.set(next);
    this.baseline.set(draftFingerprint(next));
    this.baselineCodedJson.set(null);
    this.durationDrafts.set({});
    this.invalidTermSet.set(null);
    this.hostFindings.set([]);
    this.nameTouched.set(false);
    this.controlledTermsTouched.set(false);
    this.clearDeferredSetting();
    this.focusedSetting.set(null);
    this.pendingFamilySwitch.set(null);
    this.closeCompositionDialogs();
    this.excludeExpanded.set(false);
    this.activeTab.set('rules');
  };

  get currentArtifact(): CevcdJsonObject | null {
    const report = this.internalValidation();
    if (!report.valid) return null;
    try {
      return valueConstraintToJson(this.draft());
    } catch {
      return null;
    }
  }

  get isDirty(): boolean {
    return this.dirty();
  }

  get canSave(): boolean {
    return this.internalValidation().canSave;
  }

  get validationReport(): CevcdValidationReport {
    return JsonSourcePolicy.clone(this.internalValidation());
  }

  readonly validate = (): CevcdValidationReport => {
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
    this.clearDeferredSetting();
    this.focusedSetting.set(null);
    return this.validationReport;
  };

  readonly validateArtifact = (artifact: CevcdJsonObject, _kind?: 'value-constraint'): CevcdArtifactVerdict =>
    validateValueConstraintArtifact(artifact);

  /**
   * Opens the tab holding the control a host's finding names by its JSON Pointer, and focuses the
   * control. False for a location the designer has no control for, which it leaves as it is.
   */
  readonly revealValidationFinding = (location: string): boolean => {
    const target = locateFinding(location, this.draft());
    if (!target) return false;
    this.reveal(target);
    return true;
  };

  @Output() artifactChange = new EventEmitter<CevcdJsonObject>();
  @Output() dirtyChange = new EventEmitter<boolean>();
  @Output() validationChange = new EventEmitter<CevcdValidationReport>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => this.regex.dispose());
    destroyRef.onDestroy(() => this.preview.dispose());
    destroyRef.onDestroy(() => this.versionDiff.reset());
    destroyRef.onDestroy(() => this.clearReferenceSearchTimer());
    destroyRef.onDestroy(() => this.referenceSearchController?.abort());
    destroyRef.onDestroy(() => this.clearDeferredSetting());
    destroyRef.onDestroy(() => this.identityRun++);
    const injector = inject(EnvironmentInjector);
    let lastEmittedArtifact: string | null = null;

    for (const callback of [
      () => this.dirtyChange.emit(this.dirty()),
      () => this.validationChange.emit(JsonSourcePolicy.clone(this.internalValidation())),
      () => {
        if (!this.internalValidation().valid) {
          lastEmittedArtifact = null;
          return;
        }
        try {
          const json = valueConstraintToJson(this.draft());
          const serialized = JSON.stringify(json);
          if (serialized === lastEmittedArtifact) return;
          lastEmittedArtifact = serialized;
          this.artifactChange.emit(json);
        } catch {
          // Validation already tracks invalid rule combinations.
          lastEmittedArtifact = null;
        }
      },
      () => this.readReferenceIdentities(this.draft(), this.loadValueConstraint()),
      () => this.syncDialog(this.switchDialog(), this.pendingFamilySwitch() !== null),
      () => this.syncDialog(this.referenceDialog(), this.referenceTarget() !== null),
      () => {
        this.syncDialog(this.termDialog(), this.termTarget() !== null);
        // The author came to search. The close button stands first and would take the focus.
        const picker = this.termDialogPicker();
        untracked(() => picker?.focusSearch());
      },
      // Opening the Preview tab loads it, unless the page it shows is for these rules already.
      () => {
        if (this.activeTab() === 'preview') untracked(() => this.preview.activate());
      },
    ]) {
      const ref = effect(callback, { injector });
      destroyRef.onDestroy(() => ref.destroy());
    }
  }

  /** Every revision the draft references, in includes, excludes and intersection groups. */
  private allReferences(draft: ValueConstraintDraft): ValueConstraintReferenceDraft[] {
    const fromGroups = (groups: readonly IntersectionGroupDraft[]) =>
      groups.flatMap((group) =>
        group.of.flatMap((operand) => (operand.kind === 'reference' ? [operand.reference] : [])),
      );
    return [
      ...draft.references,
      ...fromGroups(draft.intersections),
      ...draft.exclude.references,
      ...fromGroups(draft.exclude.intersections),
    ];
  }

  /**
   * Asks the host for the identity of each referenced revision the draft does not describe. With no
   * loader there is no host to ask, and nothing another loader said is shown in its place.
   */
  private readReferenceIdentities(draft: ValueConstraintDraft, load: ReferenceLoader | null): void {
    untracked(() => {
      if (!load) return;
      const references = this.allReferences(draft).filter(needsIdentity);
      const run = this.identityRun;
      for (const reference of references) {
        const key = referenceCacheKey(reference);
        if (this.identityRequests.has(key) || cachedReferenceOutcome(load, reference) !== undefined) continue;
        this.identityRequests.add(key);
        void readReferenceOutcome(load, reference).then(() => {
          // The loader this answer came from has been replaced, or the designer is gone.
          if (run !== this.identityRun) return;
          this.identityRequests.delete(key);
          this.identityRevision.update((revision) => revision + 1);
        });
      }
    });
  }

  private referenceIdentity(reference: IdentifiedReference): ReferenceOutcome | undefined {
    this.identityRevision();
    return cachedReferenceOutcome(this.loadValueConstraint(), reference);
  }

  /** The name a reference shows: its own, the host's, or a label stating why it cannot be read. */
  referenceName(reference: IdentifiedReference): string {
    const own = reference.name?.trim();
    if (own) return own;
    const found = this.referenceIdentity(reference);
    if (typeof found === 'object' && found.name) return found.name;
    return this.localizer.t(
      found === 'private'
        ? 'valueConstraint.composition.privateReference'
        : 'valueConstraint.composition.sharedReference',
    );
  }

  referenceDescription(reference: IdentifiedReference): string {
    const own = reference.description?.trim();
    if (own) return own;
    const found = this.referenceIdentity(reference);
    return typeof found === 'object' ? found.description : '';
  }

  /** The translation key of the reference's publication status, or the empty string when unknown. */
  referenceStatusKey(reference: IdentifiedReference): string {
    const found = this.referenceIdentity(reference);
    return publicationStatusLabel(reference.status ?? (typeof found === 'object' ? found.status : null));
  }

  openReference(reference: IdentifiedReference): void {
    this.openValueConstraint()?.(reference.id);
  }

  /** Opens a modal dialog that should be open, and closes one that should not. */
  private syncDialog(ref: ElementRef<HTMLDialogElement> | undefined, wanted: boolean): void {
    const dialog = ref?.nativeElement;
    if (!dialog) return;
    // jsdom has no modal dialogs, and a dialog it cannot open is still in the tree to inspect.
    if (wanted && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    else if (!wanted && dialog.open) dialog.close();
  }

  readonly summaries = computed(() => {
    if (this.locked()) {
      const issues = this.shownIssues();
      return issues.length
        ? [
            {
              kind: 'inspection',
              issues,
              title: this.localizer.t('validation.inspectionSummary', { count: issues.length }),
            },
          ]
        : [];
    }
    const errors = this.shownErrors();
    const warnings = this.shownWarnings();
    return [
      { kind: 'error', issues: errors, title: this.localizer.plural('validation.summary', errors.length) },
      { kind: 'warning', issues: warnings, title: this.localizer.plural('validation.warningSummary', warnings.length) },
    ].filter((group) => group.issues.length);
  });

  /** The shown error about a control, which it is marked invalid by and described by. */
  errorFor(setting: string): string | null {
    return this.fieldErrors().get(setting) ?? null;
  }

  /** The tabs a draft's type offers. Preview mode shows the constraint rules directly, with no tab strip. */
  private tabsFor(draft: ValueConstraintDraft): readonly VcTab[] {
    if (this.previewMode()) return ['rules'];
    return draft.family === 'iri' ? IRI_TABS : TABS;
  }

  /** Whether a tab holds a shown error. */
  tabHasErrors(tab: VcTab): boolean {
    return this.tabErrors().has(tab);
  }

  selectTab(tab: VcTab): void {
    this.activeTab.set(tab);
  }

  /** Arrow keys move between the tabs and open the one reached; Home and End reach the first and last. */
  onTabKey(event: KeyboardEvent, index: number): void {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    const tabs = this.tabs();
    const count = tabs.length;
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % count;
    else if (event.key === 'ArrowLeft') next = (index + count - 1) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    else return;
    const tab = tabs[next];
    if (!tab) return;
    event.preventDefault();
    this.selectTab(tab);
    const list = (event.currentTarget as HTMLElement).parentElement;
    list?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  /** Opens the tab holding an issue's control and focuses the control. */
  revealIssue(issue: CevcdValidationIssue): void {
    if (issue.unmapped) return;
    this.reveal({ setting: issue.setting, tab: issue.tab as FindingTarget['tab'] });
  }

  private reveal(target: FindingTarget): void {
    if (!this.locked()) {
      if (target.setting === 'name') this.nameTouched.set(true);
      if (target.setting === 'controlledTerms') this.controlledTermsTouched.set(true);
      if (target.setting === 'exclude') this.excludeExpanded.set(true);
    }
    // The header stays in view above every tab, so its controls are reached without leaving one.
    if (!HEADER_SETTINGS.has(target.setting) && this.tabs().includes(target.tab)) this.activeTab.set(target.tab);
    afterNextRender(
      () => {
        const control =
          this.controlFor(target.setting) ??
          this.host.nativeElement.shadowRoot?.querySelector<HTMLElement>('#vc-tabpanel');
        control?.focus();
      },
      { injector: this.injector },
    );
  }

  /** The element that edits a setting, if this mode draws one. */
  private controlFor(setting: string): HTMLElement | null {
    const root = this.host.nativeElement.shadowRoot ?? this.host.nativeElement;
    const focusable = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';
    switch (setting) {
      case 'rules':
        return root.querySelector<HTMLElement>('.vc-family-btn.active');
      case 'annotations':
        return root.querySelector<HTMLElement>('.vc-annotation-row input, .vc-annotation-add');
      case 'composition':
        return root.querySelector<HTMLElement>(
          '.vc-intersection-card:has(.ced-field-error) [data-vc-action="choose-terms"], .vc-composition-actions button',
        );
      case 'exclude':
        return root.querySelector<HTMLElement>('.vc-exclude .vc-composition-actions button, .vc-exclude > summary');
      case 'controlledTerms': {
        const picker = root.querySelector('cetp-term-picker')?.shadowRoot;
        const invalid = this.invalidTermSet();
        const row = invalid && validateConstraints(invalid).find((issue) => issue.code === 'depth')?.row;
        if (row != null && picker) {
          const selector = '#branch-depth-' + (row - 1);
          const depth = picker.querySelector<HTMLElement>(selector);
          if (depth) return depth;
          // A change of tab recreates the picker with its rows collapsed.
          const toggle = picker.querySelectorAll<HTMLButtonElement>('.constraint-toggle')[row - 1];
          if (toggle?.getAttribute('aria-expanded') === 'false') {
            toggle.click();
            afterNextRender(() => picker.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
            return toggle;
          }
        }
        return picker?.querySelector<HTMLElement>('input[type="search"]') ?? null;
      }
      case 'temporalType':
      case 'granularity':
        return root.querySelector<HTMLElement>(`cevcd-temporal-rules select[name="${setting}"]`);
      case 'timezoneEnabled':
        return root.querySelector<HTMLElement>('cevcd-temporal-rules input[name="timezone"]');
    }
    const element = root.querySelector<HTMLElement>(`#${this.controlId(setting)}`);
    if (!element || element.matches(focusable)) return element;
    return (
      element.querySelector<HTMLElement>('input[aria-invalid="true"]') ?? element.querySelector<HTMLElement>(focusable)
    );
  }

  /** The id of the element that edits a setting. */
  private controlId(setting: string): string {
    if (setting === 'name') return 'vc-name-input';
    if (setting === 'description') return 'vc-description-input';
    return `vc-${setting}`;
  }

  /** The label an issue about a setting is listed under. */
  private settingLabel(setting: string, draft: ValueConstraintDraft): string {
    if (setting === 'description') return this.localizer.t('valueConstraint.description');
    const row = /^annotation-(\d+)-(name|value)$/.exec(setting);
    if (row) {
      const number = Number(row[1]) + 1;
      return row[2] === 'name'
        ? this.localizer.t('valueConstraint.annotations.rowKey', { number })
        : this.localizer.t('valueConstraint.annotations.rowValue', { number });
    }
    if (draft.family === 'duration' && (setting === 'minValue' || setting === 'maxValue'))
      return this.localizer.t('fieldSettings.duration.' + setting);
    return this.localizer.t(SETTING_LABELS[setting] ?? 'valueConstraint.label');
  }

  /**
   * A duration literal in words, such as "1 day, 12 hours", using the units `rules` permits. It is
   * null when the literal cannot be expressed exactly in those units.
   */
  private readableDuration(literal: string, rules: DurationRules): string | null {
    const decomposed = DurationPolicy.toComponents(literal, rules);
    if (!decomposed) return null;
    const amounts = durationComponentUnits.flatMap((unit) => {
      const amount = decomposed.parts[unit];
      if (amount === undefined) return [];
      const key = countKey('valueConstraint.readOnly.durationAmount.' + unit, Number(amount));
      return [this.localizer.t(key, { count: this.localizer.decimal(amount) })];
    });
    const words = amounts.join(', ');
    return decomposed.negative
      ? this.localizer.t('valueConstraint.readOnly.negativeDuration', { amount: words })
      : words;
  }

  private patchDraft(changes: Partial<ValueConstraintDraft>): void {
    if (this.locked()) return;
    this.hostFindings.set([]);
    this.draft.update((current) => ({ ...current, ...changes }));
  }

  onNameChange(value: string): void {
    this.patchDraft({ name: value });
  }

  onDescriptionChange(value: string): void {
    this.patchDraft({ description: value });
  }

  requestFamilyChange(family: ValueConstraintFamilyId, invoker?: HTMLElement | null): void {
    if (this.locked() || family === this.draft().family) return;
    // Input the draft does not hold yet, such as a duration of "x" days, is lost with the rules.
    if (draftHasRules(this.draft()) || this.hasPendingInput()) {
      // Safari does not focus a button it clicks, so the button is named by the click.
      this.switchInvoker = invoker ?? this.focusedElement();
      this.pendingFamilySwitch.set(family);
      return;
    }
    this.applyFamilyChange(family);
  }

  confirmFamilySwitch(): void {
    const target = this.pendingFamilySwitch();
    this.pendingFamilySwitch.set(null);
    // A draft locked while the confirmation was open keeps its type.
    if (target && !this.locked()) this.applyFamilyChange(target);
    this.restoreSwitchFocus();
  }

  cancelFamilySwitch(): void {
    this.pendingFamilySwitch.set(null);
    this.restoreSwitchFocus();
  }

  private restoreFocus(invoker: HTMLElement | null): void {
    if (!invoker) return;
    afterNextRender(
      () => {
        if (invoker.isConnected) invoker.focus();
      },
      { injector: this.injector },
    );
  }

  private restoreSwitchFocus(): void {
    const invoker = this.switchInvoker;
    this.switchInvoker = null;
    this.restoreFocus(invoker);
  }

  private restoreDialogFocus(): void {
    const invoker = this.dialogInvoker;
    this.dialogInvoker = null;
    this.restoreFocus(invoker);
  }

  private focusedElement(): HTMLElement | null {
    const root = this.host.nativeElement.shadowRoot;
    const active = root?.activeElement ?? null;
    return active instanceof HTMLElement ? active : null;
  }

  private applyFamilyChange(family: ValueConstraintFamilyId): void {
    this.closeCompositionDialogs();
    this.preview.reset();
    this.excludeExpanded.set(false);
    this.durationDrafts.set({});
    this.invalidTermSet.set(null);
    this.hostFindings.set([]);
    this.controlledTermsTouched.set(false);
    this.draft.update((current) => resetDraftRulesForFamily(current, family));
  }

  /**
   * The inline picker reports its whole set after every edit, including one the model cannot take,
   * such as a branch depth cleared to nothing. Such a set is held apart, which keeps the draft
   * writable, marks the designer unsaved and unsavable, and gives the set back to the picker so
   * later edits, a branch scope among them, build on it. The first valid set replaces the draft.
   */
  onControlledTermsSelected(detail: ControlledTermSet): void {
    if (this.locked()) return;
    if (!detail || !Array.isArray(detail.constraints)) return;
    // Copied by reading, as the picker copies: a cleared depth is NaN, which a JSON copy refuses.
    const set = plainCopy(detail);
    this.controlledTermsTouched.set(true);
    if (validateConstraints(set, undefined, CONTROLLED_TERM_TYPES).length > 0) {
      this.hostFindings.set([]);
      this.invalidTermSet.set(set);
      return;
    }
    this.invalidTermSet.set(null);
    // A standalone value constraint states exclusions only in its top-level list.
    const next = liftOntologyExclusions({ ...this.draft(), controlledTermSet: set });
    if (draftExcludes(next)) this.excludeExpanded.set(true);
    this.patchDraft({ controlledTermSet: next.controlledTermSet, exclude: next.exclude });
  }

  /** The intersection groups of one scope. */
  intersectionsOf(scope: CompositionScope): readonly IntersectionGroupDraft[] {
    const current = this.draft();
    return scope === 'include' ? current.intersections : current.exclude.intersections;
  }

  /** Serialized coded rules of a loaded IRI draft, used to tell coded edits apart from metadata edits. */
  private codedJsonFor(draft: ValueConstraintDraft): string | null {
    if (draft.family !== 'iri' || !draftHasValues(draft)) return null;
    try {
      const rules = expansionRules(codedRulesArtifact(draft));
      return rules ? JSON.stringify(rules) : null;
    } catch {
      return null;
    }
  }

  /** The references a target holds, so a revision it already names is not offered twice. */
  private referencesAt(target: CompositionTarget): readonly ValueConstraintReferenceDraft[] {
    const current = this.draft();
    if (target.group !== null) {
      return (this.intersectionsOf(target.scope)[target.group]?.of ?? []).flatMap((operand) =>
        operand.kind === 'reference' ? [operand.reference] : [],
      );
    }
    return [...current.references, ...current.exclude.references];
  }

  private patchIntersections(scope: CompositionScope, groups: IntersectionGroupDraft[]): void {
    if (scope === 'include') this.patchDraft({ intersections: groups });
    else this.patchDraft({ exclude: { ...this.draft().exclude, intersections: groups } });
  }

  addIntersectionGroup(invoker?: HTMLElement | null): void {
    if (this.locked()) return;
    const nextIndex = this.draft().intersections.length;
    this.newGroup = nextIndex;
    this.openTermDialog({ scope: 'include', group: nextIndex }, invoker);
  }

  removeIntersectionGroup(scope: CompositionScope, index: number): void {
    if (this.locked()) return;
    this.patchIntersections(
      scope,
      this.intersectionsOf(scope).filter((_, i) => i !== index),
    );
    const remaining = this.intersectionsOf(scope).length;
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot;
        const buttons = root?.querySelectorAll<HTMLElement>(`[data-vc-group-remove="${scope}"]`) ?? [];
        const target = remaining > 0 ? buttons[Math.min(index, remaining - 1)] : null;
        const fallback =
          scope === 'include'
            ? root?.querySelector<HTMLElement>('[data-vc-action="add-group"]')
            : root?.querySelector<HTMLElement>('[data-vc-action="add-ref-exclude"]');
        (target ?? fallback)?.focus();
      },
      { injector: this.injector },
    );
  }

  removeOperand(scope: CompositionScope, group: number, operand: number): void {
    if (this.locked()) return;
    this.patchIntersections(
      scope,
      this.intersectionsOf(scope).map((entry, i) =>
        i === group ? { of: entry.of.filter((_, j) => j !== operand) } : entry,
      ),
    );
    const remaining = this.intersectionsOf(scope)[group]?.of.length ?? 0;
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot;
        const buttons = root?.querySelectorAll<HTMLElement>(`[data-vc-operand-remove="${scope}-${group}"]`) ?? [];
        const target = remaining > 0 ? buttons[Math.min(operand, remaining - 1)] : null;
        const card = root?.querySelectorAll<HTMLElement>('.vc-intersection-card')[group];
        (target ?? card?.querySelector<HTMLElement>('[data-vc-action="choose-terms"]'))?.focus();
      },
      { injector: this.injector },
    );
  }

  removeReference(scope: CompositionScope, index: number): void {
    if (this.locked()) return;
    const current = this.draft();
    if (scope === 'include') {
      this.patchDraft({ references: current.references.filter((_, i) => i !== index) });
    } else {
      this.patchDraft({
        exclude: { ...current.exclude, references: current.exclude.references.filter((_, i) => i !== index) },
      });
    }
    const remaining = scope === 'include' ? this.draft().references.length : this.draft().exclude.references.length;
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot;
        const buttons = root?.querySelectorAll<HTMLElement>(`[data-vc-ref-remove="${scope}"]`) ?? [];
        const target = remaining > 0 ? buttons[Math.min(index, remaining - 1)] : null;
        (target ?? root?.querySelector<HTMLElement>(`[data-vc-action="add-ref-${scope}"]`))?.focus();
      },
      { injector: this.injector },
    );
  }

  /**
   * The labelled source and release of one excluded term, in the active language. The Remove control
   * reads the same facts, so each of two exclusions sharing a label names its own.
   */
  private excludedTermView(term: ControlledTermConfig): ExcludedTermView {
    const t = (key: string) => this.localizer.t(key);
    const source = excludedTermSource(term);
    const details: ExcludedTermDetail[] = [];
    const add = (key: string, value: string, kind: ExcludedTermDetail['kind'] = 'text') =>
      details.push({ label: t(key), value, kind });
    if (source.termIri) add('valueConstraint.terms.iri', source.termIri, 'literal');
    if (definedByTheList(term)) {
      add('history.source', answerRegistry(constraintUri(term)) ?? t('common.definedInList'));
    } else {
      // Acronym, then system, as the constraint table writes a source.
      add('history.source', source.acronym ? `${source.acronym} · ${source.system}` : source.system);
      if (source.ontologyName) add('table.ontology', source.ontologyName);
      if (source.sourceIri) add('detail.ontologyIri', source.sourceIri, 'literal');
      if (term.sourceSystem === 'bioportal-current') {
        add('history.release', t('common.unversioned'));
      } else if (source.release) {
        add('history.release', source.release.declaredVersion ?? t('common.pinned'));
        if (source.release.effectiveDate) add('history.effectiveDate', source.release.effectiveDate);
        add('history.contentHash', source.release.id, 'literal');
      } else {
        add('history.release', t('common.latest'), 'latest');
      }
    }
    const name = [constraintLabel(term), ...details.map((detail) => `${detail.label}: ${detail.value}`)].join(', ');
    return { details, removeLabel: this.localizer.t('valueConstraint.composition.removeItem', { name }) };
  }

  /** The terms, their pinned releases, stored facts and Remove names, as one constraint table takes them. */
  private excludedTermTable(terms: readonly ControlledTermConfig[]): ExcludedTermTable {
    const views = terms.map((term) => this.excludedTermView(term));
    return {
      set: { constraints: [...terms], actions: [] },
      versions: terms.map((term) => term.version),
      details: views.map((view) => view.details),
      removeLabels: views.map((view) => view.removeLabel),
    };
  }

  /** Splits a group's operands into runs, so consecutive terms share a table and the order stays the group's. */
  private excludedOperandRuns(group: IntersectionGroupDraft): ExcludedOperandRun[] {
    const runs: ExcludedOperandRun[] = [];
    let terms: ControlledTermConfig[] = [];
    const closeTerms = () => {
      if (terms.length) runs.push({ kind: 'terms', table: this.excludedTermTable(terms) });
      terms = [];
    };
    for (const operand of group.of) {
      if (operand.kind === 'term') {
        terms.push(operand.term);
      } else {
        closeTerms();
        runs.push({ kind: 'reference', reference: operand.reference });
      }
    }
    closeTerms();
    return runs;
  }

  removeExcludedTerm(index: number): void {
    if (this.locked()) return;
    const exclude = this.draft().exclude;
    this.patchDraft({ exclude: { ...exclude, terms: exclude.terms.filter((_, i) => i !== index) } });
  }

  onExcludeToggle(event: Event): void {
    this.excludeExpanded.set((event.target as HTMLDetailsElement).open);
  }

  openReferenceDialog(target: CompositionTarget, invoker?: HTMLElement | null): void {
    if (this.locked()) return;
    this.dialogInvoker = invoker ?? this.focusedElement();
    this.referenceSearchController?.abort();
    this.referenceSearchController = null;
    this.referenceQuery.set('');
    this.referenceResults.set([]);
    this.referenceNextCursor.set(null);
    this.referenceLoadingMore.set(false);
    this.referenceLoadMoreFailed.set(false);
    this.referenceSearchState.set('idle');
    this.manualReferenceId.set('');
    this.manualReferenceVersion.set('');
    this.referenceErrorKey.set(null);
    this.referenceTarget.set(target);
    if (this.searchValueConstraints()) {
      void this.runReferenceSearch();
    }
  }

  formatTimestamp(iso: string | null): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const locale = this.localizer.language() === 'hu' ? 'hu-HU' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  }

  private clearDeferredSetting(): void {
    if (this.deferredSettingTimer !== null) {
      clearTimeout(this.deferredSettingTimer);
      this.deferredSettingTimer = null;
    }
    this.deferredSetting.set(null);
  }

  private deferSettingError(setting: string): void {
    if (this.focusedSetting() !== setting) return;
    if (this.deferredSettingTimer !== null) clearTimeout(this.deferredSettingTimer);
    this.deferredSetting.set(setting);
    this.deferredSettingTimer = setTimeout(() => {
      this.deferredSettingTimer = null;
      if (this.deferredSetting() === setting) this.deferredSetting.set(null);
    }, 450);
  }

  onSettingFocus(setting: string): void {
    this.focusedSetting.set(setting);
  }

  onSettingBlur(setting: string): void {
    if (this.focusedSetting() === setting) this.focusedSetting.set(null);
    if (this.deferredSetting() === setting) this.clearDeferredSetting();
  }

  private clearReferenceSearchTimer(): void {
    if (this.referenceSearchTimer !== null) {
      clearTimeout(this.referenceSearchTimer);
      this.referenceSearchTimer = null;
    }
  }

  onReferenceQueryInput(value: string): void {
    this.referenceQuery.set(value);
    this.clearReferenceSearchTimer();
    if (!this.searchValueConstraints() || this.referenceTarget() === null) return;
    this.referenceSearchTimer = setTimeout(() => {
      this.referenceSearchTimer = null;
      void this.runReferenceSearch();
    }, 200);
  }

  closeReferenceDialog(): void {
    this.clearReferenceSearchTimer();
    this.referenceSearchController?.abort();
    this.referenceSearchController = null;
    this.referenceSearchRun++;
    this.referenceNextCursor.set(null);
    this.referenceLoadingMore.set(false);
    this.referenceLoadMoreFailed.set(false);
    this.referenceTarget.set(null);
    this.restoreDialogFocus();
  }

  /** Why a search result cannot be referenced from the open dialog's target, or null when it can. */
  private unavailableReason(summary: CevcdValueConstraintSummary): UnavailableReason | null {
    const target = this.referenceTarget();
    const selfId = this.draft().id;
    const trimmed = { id: summary.id.trim(), version: summary.version.trim() };
    if (selfId !== null && sameIri(trimmed.id, selfId)) return 'selfReference';
    if (summary.status !== 'bibo:published') return 'notPublished';
    if (summary.datatype !== 'iri') return 'notCoded';
    if (target && this.referencesAt(target).some((entry) => referenceKey(entry) === referenceKey(trimmed))) {
      return 'duplicate';
    }
    return null;
  }

  async runReferenceSearch(append = false): Promise<void> {
    this.clearReferenceSearchTimer();
    const search = this.searchValueConstraints();
    if (!search || this.referenceTarget() === null) return;
    const cursor = append ? this.referenceNextCursor() : null;
    if (append && (!cursor || this.referenceLoadingMore())) return;
    this.referenceSearchController?.abort();
    const controller = new AbortController();
    this.referenceSearchController = controller;
    const run = ++this.referenceSearchRun;
    if (append) {
      this.referenceLoadingMore.set(true);
      this.referenceLoadMoreFailed.set(false);
    } else {
      this.referenceSearchState.set('searching');
      this.referenceNextCursor.set(null);
      this.referenceLoadingMore.set(false);
      this.referenceLoadMoreFailed.set(false);
      this.referenceErrorKey.set(null);
    }
    try {
      const options = {
        paginated: true,
        ...(cursor ? { cursor } : {}),
        signal: controller.signal,
      };
      const found = await search(this.referenceQuery().trim(), options);
      if (run !== this.referenceSearchRun || controller.signal.aborted) return;
      const page = !Array.isArray(found) && found && typeof found === 'object' && 'results' in found ? found : null;
      const summaries: readonly CevcdValueConstraintSummary[] = Array.isArray(found)
        ? found
        : Array.isArray(page?.results)
          ? page.results
          : [];
      const nextCursor = typeof page?.nextCursor === 'string' && page.nextCursor ? page.nextCursor : null;
      const candidates: ReferenceCandidate[] = summaries
        .filter((summary) => typeof summary?.id === 'string' && typeof summary?.version === 'string')
        .map((summary) => ({ summary: { ...summary }, unavailable: this.unavailableReason(summary) }));
      if (append) {
        const existing = this.referenceResults();
        const seen = new Set(existing.map((entry) => referenceKey(entry.summary)));
        const fresh = candidates.filter((entry) => !seen.has(referenceKey(entry.summary)));
        this.referenceResults.set([...existing, ...fresh]);
      } else {
        this.referenceResults.set(candidates);
      }
      this.referenceNextCursor.set(nextCursor);
      this.referenceSearchState.set('done');
    } catch {
      if (run !== this.referenceSearchRun || controller.signal.aborted) return;
      if (append) {
        this.referenceLoadMoreFailed.set(true);
      } else {
        this.referenceResults.set([]);
        this.referenceNextCursor.set(null);
        this.referenceSearchState.set('failed');
      }
    } finally {
      if (run === this.referenceSearchRun) {
        this.referenceLoadingMore.set(false);
        this.referenceSearchController = null;
      }
    }
  }

  chooseReference(candidate: ReferenceCandidate): void {
    if (candidate.unavailable !== null) return;
    const { id, version, name, description, status } = candidate.summary;
    this.addReference({
      id: id.trim(),
      version: version.trim(),
      ...(name?.trim() ? { name: name.trim() } : {}),
      ...(description?.trim() ? { description: description.trim() } : {}),
      ...(status ? { status } : {}),
    });
  }

  addManualReference(): void {
    this.addReference({ id: this.manualReferenceId().trim(), version: this.manualReferenceVersion().trim() });
  }

  /** Adds a reference to the open dialog's target, or says why it cannot. */
  addReference(reference: ValueConstraintReferenceDraft): boolean {
    const target = this.referenceTarget();
    if (this.locked() || target === null) return false;
    const normalized: ValueConstraintReferenceDraft = {
      ...reference,
      id: reference.id.trim(),
      version: reference.version.trim(),
    };
    const error =
      referenceError(normalized, this.draft().id) ??
      (this.referencesAt(target).some((entry) => referenceKey(entry) === referenceKey(normalized))
        ? 'valueConstraint.composition.errors.duplicate'
        : null);
    if (error) {
      this.referenceErrorKey.set(error);
      return false;
    }
    const current = this.draft();
    if (target.group !== null) {
      this.patchIntersections(
        target.scope,
        this.intersectionsOf(target.scope).map((group, i) =>
          i === target.group ? { of: [...group.of, { kind: 'reference', reference: normalized }] } : group,
        ),
      );
    } else if (target.scope === 'include') {
      this.patchDraft({ references: [...current.references, normalized] });
    } else {
      this.patchDraft({ exclude: { ...current.exclude, references: [...current.exclude.references, normalized] } });
    }
    this.controlledTermsTouched.set(true);
    if (target.group === this.newGroup) this.newGroup = null;
    this.closeReferenceDialog();
    return true;
  }

  openTermDialog(target: CompositionTarget, invoker?: HTMLElement | null): void {
    if (this.locked()) return;
    this.dialogInvoker = invoker ?? this.focusedElement();
    const terms: ControlledTermConfig[] =
      target.group !== null
        ? (this.intersectionsOf(target.scope)[target.group]?.of ?? []).flatMap((operand) =>
            operand.kind === 'term' ? [operand.term] : [],
          )
        : target.scope === 'exclude'
          ? this.draft().exclude.terms
          : this.draft().controlledTermSet.constraints;
    this.termDialogSet.set({ constraints: JsonSourcePolicy.clone(terms), actions: [] });
    this.termTarget.set(target);
  }

  /** The browser's own request to close, such as Escape on the close button. */
  onTermDialogCancel(event: Event): void {
    if (event.defaultPrevented) return;
    event.preventDefault();
    this.requestTermDialogClose();
  }

  /** The close button and Escape. Edits that have not been applied are asked about first. */
  requestTermDialogClose(): void {
    if (this.termDialogPending()) this.discardingTerms.set(true);
    else this.closeTermDialog();
  }

  /**
   * A browser can close the dialog without letting `cancel` prevent it, when the author has not
   * interacted since the last request. The dialog reopens around unapplied edits and asks about
   * them, and otherwise finishes closing.
   */
  onTermDialogClose(event: Event): void {
    const dialog = this.termDialog()?.nativeElement;
    if (!dialog || event.target !== dialog || dialog.open || this.termTarget() === null) return;
    if (this.termDialogPending()) {
      dialog.showModal();
      this.discardingTerms.set(true);
    } else this.closeTermDialog();
  }

  private termDialogPending(): boolean {
    return !!this.termDialog()?.nativeElement.querySelector('cetp-term-picker[cetp-pending]');
  }

  /** Closes the term dialog without creating an empty intersection group. */
  closeTermDialog(): void {
    this.newGroup = null;
    this.discardingTerms.set(false);
    this.termTarget.set(null);
    this.restoreDialogFocus();
  }

  /** Replaces the terms the term dialog's target holds with the ones the author chose. */
  onTermDialogSelected(detail: ControlledTermSet): void {
    const target = this.termTarget();
    if (this.locked() || target === null || !detail || !Array.isArray(detail.constraints)) return;
    const terms = JsonSourcePolicy.clone(detail.constraints).map((term) => {
      if (term.sourceType !== 'ontology' || !term.exclusions) return term;
      const rest = { ...term };
      delete rest.exclusions;
      return rest;
    });
    if (target.group !== null) {
      const existing = this.intersectionsOf(target.scope);
      if (target.group === this.newGroup && target.group >= existing.length) {
        if (terms.length === 0) {
          this.newGroup = null;
          this.termTarget.set(null);
          this.restoreDialogFocus();
          return;
        }
        this.patchIntersections(target.scope, [
          ...existing,
          { of: terms.map((term) => ({ kind: 'term' as const, term })) },
        ]);
      } else {
        this.patchIntersections(
          target.scope,
          existing.map((group, i) => {
            if (i !== target.group) return group;
            let termCursor = 0;
            let lastTermPosition = -1;
            const merged: IntersectionGroupDraft['of'][number][] = [];
            for (const operand of group.of) {
              if (operand.kind === 'reference') {
                merged.push(operand);
              } else if (termCursor < terms.length) {
                merged.push({ kind: 'term', term: terms[termCursor++]! });
                lastTermPosition = merged.length - 1;
              }
            }
            if (termCursor < terms.length) {
              const remaining = terms.slice(termCursor).map((term) => ({ kind: 'term' as const, term }));
              if (lastTermPosition >= 0) merged.splice(lastTermPosition + 1, 0, ...remaining);
              else merged.push(...remaining);
            }
            return { of: merged };
          }),
        );
      }
    } else if (target.scope === 'exclude') {
      this.patchDraft({ exclude: { ...this.draft().exclude, terms } });
    } else {
      this.patchDraft({ controlledTermSet: { ...this.draft().controlledTermSet, constraints: terms } });
    }
    this.controlledTermsTouched.set(true);
    this.newGroup = null;
    this.termTarget.set(null);
    this.restoreDialogFocus();
  }

  private closeCompositionDialogs(): void {
    this.clearReferenceSearchTimer();
    this.referenceSearchController?.abort();
    this.referenceSearchController = null;
    this.newGroup = null;
    this.dialogInvoker = null;
    this.referenceSearchRun++;
    this.referenceNextCursor.set(null);
    this.referenceLoadingMore.set(false);
    this.referenceLoadMoreFailed.set(false);
    this.referenceTarget.set(null);
    this.discardingTerms.set(false);
    this.termTarget.set(null);
  }

  onNumberInput(field: 'minLength' | 'maxLength' | 'decimalPlaces', source: HTMLInputElement | string): void {
    this.deferSettingError(field);
    if (typeof source !== 'string' && source.validity?.badInput) {
      this.patchDraft({ [field]: Number.NaN });
      return;
    }
    const raw = typeof source === 'string' ? source : source.value;
    const trimmed = raw.trim();
    if (trimmed === '') {
      this.patchDraft({ [field]: null });
      return;
    }
    const parsed = Number(trimmed);
    this.patchDraft({ [field]: Number.isFinite(parsed) ? parsed : Number.NaN });
  }

  onTextField(
    field: 'regex' | 'minValue' | 'maxValue' | 'unit' | 'schemaIdentifier' | 'language',
    value: string,
  ): void {
    this.deferSettingError(field);
    this.patchDraft({ [field]: value });
  }

  onNumericDatatypeChange(datatype: string): void {
    this.patchDraft({ datatype });
  }

  onTemporalDatatypeChange(datatype: TemporalDatatype): void {
    const validGranularities = TemporalDefaultPolicy.granularitiesFor(datatype);
    const currentGran = this.draft().granularity;
    const granularity = validGranularities.includes(currentGran)
      ? currentGran
      : defaultGranularityForTemporal(datatype);
    this.patchDraft({
      datatype,
      granularity,
      timezoneEnabled: datatype === 'xsd:date' || granularity === 'day' ? null : Boolean(this.draft().timezoneEnabled),
    });
  }

  onTemporalGranularityChange(granularity: TemporalGranularity): void {
    this.patchDraft({
      granularity,
      timezoneEnabled:
        this.draft().datatype === 'xsd:date' || granularity === 'day' ? null : Boolean(this.draft().timezoneEnabled),
    });
  }

  onTimezoneChange(enabled: boolean): void {
    this.patchDraft({ timezoneEnabled: enabled });
  }

  onDurationEndpointChange(endpoint: 'coarsestGranularity' | 'finestGranularity', value: string): void {
    this.patchDraft({ [endpoint]: value || null });
  }

  onDurationBoundChange(bound: 'minValue' | 'maxValue', value: string | null): void {
    this.setDurationDraft(bound, null);
    if (bound === 'minValue') this.patchDraft({ durationMin: value });
    else this.patchDraft({ durationMax: value });
  }

  setDurationDraft(bound: 'minValue' | 'maxValue', draft: string | null): void {
    if (this.locked()) return;
    if (draft !== null) this.hostFindings.set([]);
    this.durationDrafts.update((current) => {
      const next = { ...current };
      if (draft === null) delete next[bound];
      else next[bound] = draft;
      return next;
    });
  }

  addAnnotation(): void {
    if (this.locked()) return;
    this.patchDraft({
      annotations: [...this.draft().annotations, { name: '', kind: 'literal', value: '' }],
    });
  }

  updateAnnotation(index: number, patch: Partial<ValueConstraintAnnotation>): void {
    if (this.locked()) return;
    const next = this.draft().annotations.map((entry, i) => (i === index ? { ...entry, ...patch } : entry));
    this.patchDraft({ annotations: next });
  }

  /**
   * Removes one annotation and keeps focus in the list: on the Remove button of the row that takes
   * its place, else of the row before it, else on Add annotation.
   */
  removeAnnotation(index: number): void {
    if (this.locked()) return;
    this.patchDraft({ annotations: this.draft().annotations.filter((_, i) => i !== index) });
    const remaining = this.draft().annotations.length;
    afterNextRender(
      () => {
        const root = this.host.nativeElement.shadowRoot;
        const removes = root?.querySelectorAll<HTMLElement>('.vc-annotation-remove') ?? [];
        const target = remaining > 0 ? removes[Math.min(index, remaining - 1)] : null;
        (target ?? root?.querySelector<HTMLElement>('.vc-annotation-add'))?.focus();
      },
      { injector: this.injector },
    );
  }
}
