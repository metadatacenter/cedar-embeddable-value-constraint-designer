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
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
  DurationPolicy,
  DurationRules,
  durationComponentUnits,
  JsonSourcePolicy,
  RegexChecks,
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
} from '../cevcd-public-api';
import { CedarEmbeddableTermPicker } from '../cedar-embeddable-term-picker';
import { FontRegistrar } from '../font-registrar/font-registrar';
import { countKey, languageOf, Localizer, provideLocalization } from '../i18n/localization';
import { Icon } from '../icon';
import type { ControlledTermSet } from '../search/constraint-set';
import { validateConstraints } from '../search/constraint-validation';
import { plainCopy } from '../search/plain-copy';
import type { SearchKind } from '../search/search-types';
import { DurationInputComponent, durationUnits } from './controls/duration-input.component';
import { TemporalRulesComponent } from './controls/temporal-rules.component';
import { WrappingNameDirective } from './controls/wrapping-name.directive';
import {
  annotationProblems,
  buildValueConstraint,
  defaultGranularityForTemporal,
  draftFingerprint,
  draftHasRules,
  FindingTarget,
  locateFinding,
  newValueConstraintDraft,
  NUMERIC_TYPES,
  readValueConstraint,
  resetDraftRulesForFamily,
  ruleFailure,
  ruleProblems,
  TemporalDatatype,
  TemporalGranularity,
  validateValueConstraintArtifact,
  ValueConstraintAnnotation,
  ValueConstraintDraft,
  ValueConstraintFamilyId,
  valueConstraintToJson,
  valueConstraintToYaml,
} from './model/value-constraint-draft';
import { publicationStatusLabel } from './publication-status';

type VcTab = 'rules' | 'annotations' | 'metadata' | 'version';

const TABS: readonly VcTab[] = ['rules', 'annotations', 'metadata', 'version'];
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

@Component({
  selector: 'cevcd-designer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.ShadowDom,
  imports: [
    FontRegistrar,
    Icon,
    CedarEmbeddableTermPicker,
    DurationInputComponent,
    TemporalRulesComponent,
    WrappingNameDirective,
    TranslatePipe,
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

  readonly tabs = TABS;
  readonly families = FAMILIES;
  readonly controlledTermTypes = CONTROLLED_TERM_TYPES;
  readonly numericTypes = NUMERIC_TYPES;
  readonly durationUnits = durationUnits;
  readonly publicationStatusLabel = publicationStatusLabel;
  readonly terminologyBaseUrl = signal<string | null>(null);
  readonly previewMode = signal(false);

  readonly draft = signal<ValueConstraintDraft>(newValueConstraintDraft('iri'));
  private readonly baseline = signal<string>(draftFingerprint(newValueConstraintDraft('iri')));
  private readonly hostReadOnly = signal(false);
  private readonly hostFindings = signal<CevcdHostFinding[]>([]);
  readonly nameTouched = signal(false);
  readonly controlledTermsTouched = signal(false);
  readonly activeTab = signal<VcTab>('rules');
  readonly pendingFamilySwitch = signal<ValueConstraintFamilyId | null>(null);
  readonly durationDrafts = signal<Partial<Record<'minValue' | 'maxValue', string>>>({});
  /**
   * The constraint set the inline picker last reported while it holds an edit the model cannot
   * take, such as a branch depth cleared to nothing. Kept apart from the draft, which holds only
   * a set the model can write, and given back to the picker so the edit survives a change of tab.
   */
  readonly invalidTermSet = signal<ControlledTermSet | null>(null);
  readonly exchangeFormat = signal<'json' | 'yaml'>('json');
  readonly importText = signal('');
  readonly importError = signal<string | null>(null);
  readonly copyNotice = signal<string | null>(null);

  /** The control that asked to switch the value constraint type, which focus returns to. */
  private switchInvoker: HTMLElement | null = null;

  private readonly switchDialog = viewChild<ElementRef<HTMLDialogElement>>('switchDialog');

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

  readonly serializedExport = computed(() => {
    if (this.hasPendingInput()) return '';
    try {
      const current = this.draft();
      if (this.exchangeFormat() === 'yaml') {
        return valueConstraintToYaml(current);
      }
      return JSON.stringify(valueConstraintToJson(current), null, 2);
    } catch {
      return '';
    }
  });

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
    } else if (iri && current.controlledTermSet.constraints.length === 0) {
      add(
        'controlledTerms',
        'rules',
        'emptyControlledTerms',
        this.localizer.t('valueConstraint.errors.emptyControlledTerms'),
        'model',
        this.controlledTermsTouched(),
      );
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

    for (const problem of ruleProblems(current)) {
      add(problem.setting, 'rules', 'invalidRules', this.localizer.t(problem.key), 'model', true);
    }

    this.regexRevision();
    const pattern = this.regex.run(() =>
      current.family === 'text' && current.regex !== '' ? RegexChecks.inspect(current.regex) : 'valid',
    );
    if (pattern === 'invalid') {
      add('regex', 'rules', 'invalidRules', this.localizer.t('valueConstraint.errors.regex'), 'model', true);
    } else if (pattern !== 'valid' && pattern !== 'match' && pattern !== 'pending') {
      add(
        'regex',
        'rules',
        'patternEvaluation',
        this.localizer.t('valueConstraint.errors.patternEvaluation'),
        'model',
        true,
      );
    }

    // The model makes the final decision. Translate any remaining failure at its control.
    if (issues.every((issue) => issue.setting === 'name')) {
      try {
        buildValueConstraint(nameBlank ? { ...current, name: 'Placeholder' } : current);
      } catch (error: unknown) {
        const failure = ruleFailure(current, error);
        add(failure.setting, 'rules', 'invalidRules', this.localizer.t(failure.key), 'model', true);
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
    this.previewMode.set(Boolean(value?.previewMode));
  }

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
    const parsed = readValueConstraint(source);
    const keepTab = options?.preserveView ? this.activeTab() : 'rules';
    this.draft.set(parsed);
    this.baseline.set(draftFingerprint(parsed));
    this.durationDrafts.set({});
    this.invalidTermSet.set(null);
    this.hostFindings.set([]);
    this.nameTouched.set(true);
    this.controlledTermsTouched.set(true);
    this.pendingFamilySwitch.set(null);
    this.importError.set(null);
    this.activeTab.set(keepTab);
  };

  readonly newArtifact = (family?: CevcdValueConstraintFamily): void => {
    const next = newValueConstraintDraft(family ?? 'iri');
    this.draft.set(next);
    this.baseline.set(draftFingerprint(next));
    this.durationDrafts.set({});
    this.invalidTermSet.set(null);
    this.hostFindings.set([]);
    this.nameTouched.set(false);
    this.controlledTermsTouched.set(false);
    this.pendingFamilySwitch.set(null);
    this.importError.set(null);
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
    return draftFingerprint(this.draft()) !== this.baseline() || this.hasPendingInput();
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
    const injector = inject(EnvironmentInjector);

    for (const callback of [
      () => this.dirtyChange.emit(this.isDirty),
      () => this.validationChange.emit(JsonSourcePolicy.clone(this.internalValidation())),
      () => {
        if (!this.internalValidation().valid) return;
        try {
          this.artifactChange.emit(valueConstraintToJson(this.draft()));
        } catch {
          // Validation already tracks invalid rule combinations.
        }
      },
      () => {
        const dialog = this.switchDialog()?.nativeElement;
        if (this.pendingFamilySwitch() && dialog && !dialog.open) {
          dialog.showModal();
        } else if (!this.pendingFamilySwitch() && dialog?.open) {
          dialog.close();
        }
      },
    ]) {
      const ref = effect(callback, { injector });
      destroyRef.onDestroy(() => ref.destroy());
    }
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
    const count = this.tabs.length;
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % count;
    else if (event.key === 'ArrowLeft') next = (index + count - 1) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    else return;
    const tab = this.tabs[next];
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
    }
    // The header stays in view above every tab, so its controls are reached without leaving one.
    if (!HEADER_SETTINGS.has(target.setting) && TABS.includes(target.tab)) this.activeTab.set(target.tab);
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

  private restoreSwitchFocus(): void {
    const invoker = this.switchInvoker;
    this.switchInvoker = null;
    if (!invoker) return;
    afterNextRender(
      () => {
        if (invoker.isConnected) invoker.focus();
      },
      { injector: this.injector },
    );
  }

  private focusedElement(): HTMLElement | null {
    const root = this.host.nativeElement.shadowRoot;
    const active = root?.activeElement ?? null;
    return active instanceof HTMLElement ? active : null;
  }

  private applyFamilyChange(family: ValueConstraintFamilyId): void {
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
    this.patchDraft({ controlledTermSet: set });
  }

  onNumberInput(field: 'minLength' | 'maxLength' | 'decimalPlaces', raw: string): void {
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

  async copyExport(): Promise<void> {
    const text = this.serializedExport();
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      this.copyNotice.set(this.localizer.t('valueConstraint.exchange.copied'));
      setTimeout(() => this.copyNotice.set(null), 2000);
    } catch {
      this.copyNotice.set(null);
    }
  }

  downloadExport(): void {
    const text = this.serializedExport();
    if (!text) return;
    const ext = this.exchangeFormat() === 'yaml' ? 'yaml' : 'json';
    const mime = ext === 'yaml' ? 'application/yaml' : 'application/json';
    const safeName = (this.draft().name.trim() || 'value-constraint').replace(/[^a-zA-Z0-9._-]+/g, '-');
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeName}.${ext}`;
    link.click();
    URL.revokeObjectURL(url);
  }

  applyImport(): void {
    if (this.locked()) return;
    const raw = this.importText().trim();
    if (!raw) return;
    try {
      const parsed = readValueConstraint(raw);
      // Preserve current resource identity & lifecycle when importing rules into an existing draft.
      const current = this.draft();
      this.draft.set({
        ...parsed,
        id: current.id,
        version: current.version,
        status: current.status,
        previousVersion: current.previousVersion,
        createdOn: current.createdOn,
        createdBy: current.createdBy,
        lastUpdatedOn: current.lastUpdatedOn,
        modifiedBy: current.modifiedBy,
      });
      this.durationDrafts.set({});
      this.invalidTermSet.set(null);
      this.importError.set(null);
      this.importText.set('');
      this.activeTab.set('rules');
    } catch (error: unknown) {
      this.importError.set(error instanceof Error ? error.message : String(error));
    }
  }
}
