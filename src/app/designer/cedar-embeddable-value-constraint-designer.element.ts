import {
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
import type { SearchKind } from '../search/search-types';
import { DurationInputComponent, durationUnits } from './controls/duration-input.component';
import { TemporalRulesComponent } from './controls/temporal-rules.component';
import { WrappingNameDirective } from './controls/wrapping-name.directive';
import {
  buildValueConstraint,
  defaultGranularityForTemporal,
  draftHasRules,
  newValueConstraintDraft,
  NUMERIC_TYPES,
  readValueConstraint,
  resetDraftRulesForFamily,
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

const FAMILIES: readonly ValueConstraintFamilyId[] = ['iri', 'text', 'numeric', 'temporal', 'duration', 'boolean'];
const CONTROLLED_TERM_TYPES: readonly SearchKind[] = ['class', 'branch', 'ontology'];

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

  readonly families = FAMILIES;
  readonly controlledTermTypes = CONTROLLED_TERM_TYPES;
  readonly numericTypes = NUMERIC_TYPES;
  readonly durationUnits = durationUnits;
  readonly publicationStatusLabel = publicationStatusLabel;
  readonly terminologyBaseUrl = signal<string | null>(null);
  readonly previewMode = signal(false);

  readonly draft = signal<ValueConstraintDraft>(newValueConstraintDraft('iri'));
  private readonly baseline = signal<string>(JsonSourcePolicy.stringify(newValueConstraintDraft('iri')));
  private readonly hostReadOnly = signal(false);
  private readonly hostFindings = signal<CevcdHostFinding[]>([]);
  readonly nameTouched = signal(false);
  readonly controlledTermsTouched = signal(false);
  readonly activeTab = signal<VcTab>('rules');
  readonly pendingFamilySwitch = signal<ValueConstraintFamilyId | null>(null);
  readonly durationDrafts = signal<Partial<Record<'minValue' | 'maxValue', string>>>({});
  readonly exchangeFormat = signal<'json' | 'yaml'>('json');
  readonly importText = signal('');
  readonly importError = signal<string | null>(null);
  readonly copyNotice = signal<string | null>(null);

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
        return current.minLength !== null || current.maxLength !== null || current.regex.trim() !== '';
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

  readonly serializedExport = computed(() => {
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

  readonly internalValidation = computed<CevcdValidationReport>(() => {
    const current = this.draft();
    const issues: CevcdValidationIssue[] = [];
    const nameBlank = !current.name.trim();
    if (nameBlank) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.localizer.t('valueConstraint.name'),
        setting: 'name',
        tab: 'rules',
        code: 'nameRequired',
        message: this.localizer.t('valueConstraint.errors.nameRequired'),
        severity: 'error',
        source: 'model',
        shown: this.nameTouched(),
      });
    }

    const durDrafts = this.durationDrafts();
    for (const bound of ['minValue', 'maxValue'] as const) {
      if (durDrafts[bound] !== undefined) {
        issues.push({
          nodeId: 0,
          path: [],
          label: this.localizer.t('fieldSettings.duration.' + bound),
          setting: bound,
          tab: 'rules',
          code: 'invalidDuration',
          message: this.localizer.t('fieldSettings.duration.invalid'),
          severity: 'error',
          source: 'draft',
          shown: true,
        });
      }
    }

    if (current.family === 'iri' && current.controlledTermSet.constraints.length === 0) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.localizer.t('valueConstraint.families.iri'),
        setting: 'controlledTerms',
        tab: 'rules',
        code: 'emptyControlledTerms',
        message: this.localizer.t('valueConstraint.errors.emptyControlledTerms'),
        severity: 'error',
        source: 'model',
        shown: this.controlledTermsTouched(),
      });
    } else if (issues.every((issue) => issue.setting === 'name')) {
      try {
        buildValueConstraint(nameBlank ? { ...current, name: 'Placeholder' } : current);
      } catch (error: unknown) {
        const raw = error instanceof Error ? error.message : String(error);
        const translated = raw.startsWith('annotations.') || raw.startsWith('errors.') ? this.localizer.t(raw) : raw;
        issues.push({
          nodeId: 0,
          path: [],
          label: this.localizer.t('valueConstraint.tabs.rules'),
          setting: 'rules',
          tab: 'rules',
          code: 'invalidRules',
          message: translated,
          severity: 'error',
          source: 'model',
          shown: true,
        });
      }
    }

    for (const finding of this.hostFindings()) {
      issues.push({
        nodeId: 0,
        path: [],
        label: this.localizer.t('valueConstraint.label'),
        setting: 'host',
        tab: 'rules',
        code: 'host',
        message: finding.message,
        severity: finding.severity,
        source: 'host',
        location: finding.location,
        shown: true,
      });
    }

    const hasError = issues.some((issue) => issue.severity === 'error');
    const valid = !hasError;
    return {
      valid,
      canSave: valid && !this.locked(),
      issues,
    };
  });

  readonly shownIssues = computed(() => this.internalValidation().issues.filter((issue) => issue.shown));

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
    this.baseline.set(JsonSourcePolicy.stringify(parsed));
    this.durationDrafts.set({});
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
    this.baseline.set(JsonSourcePolicy.stringify(next));
    this.durationDrafts.set({});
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
    return (
      JsonSourcePolicy.stringify(this.draft()) !== this.baseline() || Object.keys(this.durationDrafts()).length > 0
    );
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

  readonly revealValidationFinding = (location: string): boolean => {
    if (location.includes('annotations')) {
      this.activeTab.set('annotations');
      return true;
    }
    this.activeTab.set('rules');
    return true;
  };

  @Output() artifactChange = new EventEmitter<CevcdJsonObject>();
  @Output() dirtyChange = new EventEmitter<boolean>();
  @Output() validationChange = new EventEmitter<CevcdValidationReport>();

  constructor() {
    const destroyRef = inject(DestroyRef);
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

  protected validationSummaryText(count: number): string {
    return this.localizer.plural('validation.summary', count);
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

  requestFamilyChange(family: ValueConstraintFamilyId): void {
    if (this.locked() || family === this.draft().family) return;
    if (draftHasRules(this.draft())) {
      this.pendingFamilySwitch.set(family);
      return;
    }
    this.applyFamilyChange(family);
  }

  confirmFamilySwitch(): void {
    const target = this.pendingFamilySwitch();
    this.pendingFamilySwitch.set(null);
    if (target) this.applyFamilyChange(target);
  }

  cancelFamilySwitch(): void {
    this.pendingFamilySwitch.set(null);
  }

  private applyFamilyChange(family: ValueConstraintFamilyId): void {
    this.durationDrafts.set({});
    this.hostFindings.set([]);
    this.controlledTermsTouched.set(false);
    this.draft.update((current) => resetDraftRulesForFamily(current, family));
  }

  onControlledTermsSelected(detail: ControlledTermSet): void {
    if (this.locked()) return;
    if (!detail || !Array.isArray(detail.constraints)) return;
    this.controlledTermsTouched.set(true);
    this.patchDraft({ controlledTermSet: JsonSourcePolicy.clone(detail) });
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

  removeAnnotation(index: number): void {
    if (this.locked()) return;
    this.patchDraft({ annotations: this.draft().annotations.filter((_, i) => i !== index) });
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
      this.importError.set(null);
      this.importText.set('');
      this.activeTab.set('rules');
    } catch (error: unknown) {
      this.importError.set(error instanceof Error ? error.message : String(error));
    }
  }
}
