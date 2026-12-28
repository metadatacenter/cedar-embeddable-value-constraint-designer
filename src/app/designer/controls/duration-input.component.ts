import { ChangeDetectionStrategy, Component, Input, OnChanges, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
  DurationComponentUnit,
  DurationPolicy,
  DurationRules,
  durationComponentUnits,
  durationUnits,
} from 'cedar-model-typescript-library';

export { durationUnits };

/** Duration bound editor backed by DurationPolicy component decomposition. */
@Component({
  selector: 'cevcd-duration-input',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="locked">
      <legend>{{ label }}</legend>
      @for (unit of units; track unit) {
        <label class="unit-field"
          >{{ 'fieldSettings.duration.' + unit | translate }}
          <input
            type="text"
            autocomplete="off"
            spellcheck="false"
            [attr.data-unit]="unit"
            [attr.inputmode]="decimal(unit) ? 'decimal' : 'numeric'"
            [value]="parts[unit] ?? ''"
            [attr.aria-invalid]="!valid(unit) || (!invalid() && !!describedBy)"
            [attr.aria-describedby]="invalid() && valid(unit) ? null : describedBy"
            (input)="onUnitInput(unit, box.value)"
            #box
          />
        </label>
      }
      <label class="check negative-check">
        <input
          type="checkbox"
          spellcheck="false"
          [disabled]="unrepresentable"
          [checked]="negative"
          (change)="onNegativeChange(sign.checked)"
          #sign
        />
        {{ 'fieldSettings.duration.negative' | translate }}
      </label>
    </fieldset>
    @if (invalid() && !describedBy) {
      <p role="alert">{{ 'fieldSettings.duration.invalid' | translate }}</p>
    }
    @if (unrepresentable) {
      <p role="alert">{{ value }} — {{ 'fieldSettings.duration.inexact' | translate }}</p>
    }
  `,
  styles: [
    `
      @use '@org.metadatacenter/cedar-design-tokens/authoring';
      @use '@org.metadatacenter/cedar-design-tokens/controls';
      :host {
        display: block;
        margin-top: var(--cedar-space-3);
      }
      legend,
      label.unit-field {
        @include authoring.label-text;
      }
      legend {
        margin-bottom: var(--cedar-space-1);
      }
      fieldset {
        display: flex;
        flex-wrap: wrap;
        align-items: end;
        gap: var(--cedar-space-2);
        padding: 0;
        border: 0;
        margin: 0;
        min-width: 0;
      }
      label.unit-field {
        display: flex;
        flex-direction: column;
        gap: var(--cedar-space-1);
        flex: 0 0 auto;
        width: 76px;
        min-width: 0;
      }
      label.unit-field input {
        width: 100%;
        box-sizing: border-box;
        @include authoring.compact-control;
      }
      label.negative-check {
        display: inline-flex;
        flex-direction: row;
        align-items: center;
        gap: var(--cedar-space-1);
        min-height: var(--cedar-control-height, var(--cedar-control-height-default));
        margin-left: var(--cedar-space-1);
        @include controls.choice-text;
      }
      label.negative-check input {
        width: auto;
        min-height: 0;
        @include controls.native-choice;
      }
    `,
  ],
})
export class DurationInputComponent implements OnChanges {
  @Input({ required: true }) label = '';
  @Input() locked = false;
  @Input() value: string | null = null;
  @Input() rules: DurationRules | undefined;
  @Input() draft: string | undefined;
  /** The id of a message about the whole bound, shown beside the component, that its fields are described by. */
  @Input() describedBy: string | null = null;
  readonly invalidDraft = output<string>();
  readonly changed = output<string | null>();
  units: readonly DurationComponentUnit[] = durationComponentUnits;
  negative = false;
  parts: Partial<Record<DurationComponentUnit, string>> = {};
  unrepresentable = false;
  private lastKey = '';

  private key(value: string | null, draft: string | undefined): string {
    return JSON.stringify([value, draft ?? null, this.rules?.coarsestGranularity, this.rules?.finestGranularity]);
  }

  ngOnChanges(): void {
    const nextKey = this.key(this.value, this.draft);
    if (nextKey === this.lastKey) return;
    this.lastKey = nextKey;
    this.units = DurationPolicy.allowedComponentUnits(this.rules);
    this.negative = !!this.value?.startsWith('-');
    this.parts = {};
    this.unrepresentable = false;
    if (this.draft) {
      try {
        const { parts, negative } = JSON.parse(this.draft) as {
          parts: Partial<Record<DurationComponentUnit, string>>;
          negative: boolean;
        };
        this.parts = parts ?? {};
        this.negative = Boolean(negative);
        return;
      } catch {
        // Ignore a malformed draft string and fall back to the model value.
      }
    }
    if (!this.value) return;
    const decomposed = DurationPolicy.toComponents(this.value, this.rules);
    if (!decomposed) {
      this.unrepresentable = true;
      return;
    }
    this.negative = decomposed.negative;
    this.parts = { ...decomposed.parts };
  }

  decimal(unit: DurationComponentUnit): boolean {
    return unit === 'second' && this.rules?.finestGranularity !== 'second';
  }

  valid(unit: DurationComponentUnit): boolean {
    const text = this.parts[unit];
    return !text || (this.decimal(unit) ? /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/ : /^\d+$/).test(text);
  }

  invalid(): boolean {
    return this.units.some((unit) => !this.valid(unit));
  }

  onUnitInput(unit: DurationComponentUnit, value: string): void {
    this.parts[unit] = value;
    if (this.units.every((u) => !this.parts[u]?.trim())) {
      this.negative = false;
    }
    this.emit();
  }

  onNegativeChange(checked: boolean): void {
    this.negative = checked;
    this.emit();
  }

  emit(): void {
    this.unrepresentable = false;
    if (this.invalid()) {
      this.invalidDraft.emit(JSON.stringify({ parts: this.parts, negative: this.negative }));
      return;
    }
    const part = (unit: DurationComponentUnit) =>
      this.units.includes(unit) ? this.parts[unit]?.replace(',', '.') : undefined;
    const years = part('year');
    const months = part('month');
    const days = part('day');
    const hours = part('hour');
    const minutes = part('minute');
    const seconds = part('second');
    const literal = DurationPolicy.fromComponents({
      negative: this.negative,
      ...(years !== undefined ? { years } : {}),
      ...(months !== undefined ? { months } : {}),
      ...(days !== undefined ? { days } : {}),
      ...(hours !== undefined ? { hours } : {}),
      ...(minutes !== undefined ? { minutes } : {}),
      ...(seconds !== undefined ? { seconds } : {}),
    });
    this.lastKey = this.key(literal, undefined);
    this.changed.emit(literal);
  }
}
