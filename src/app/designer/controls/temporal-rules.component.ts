import { ChangeDetectionStrategy, Component, Input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { TemporalDefaultPolicy } from 'cedar-model-typescript-library';
import type { TemporalDatatype, TemporalGranularity } from '../model/value-constraint-draft';

/**
 * Temporal datatype, granularity, and timezone controls.
 *
 * The granularity options depend on the type, so they are drawn after the select's own bindings
 * are set. A value bound to the select would then find no option to choose and fall back to the
 * first, Year for a date, while the draft holds Day. Each option states whether it is chosen.
 */
@Component({
  selector: 'cevcd-temporal-rules',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <fieldset [disabled]="locked" class="settings-fields">
      <label
        >{{ 'fieldSettings.temporal.type' | translate
        }}<select
          name="temporalType"
          [attr.aria-invalid]="errors.has('temporalType') || null"
          [attr.aria-describedby]="errors.has('temporalType') ? 'vc-temporalType-error' : null"
          [disabled]="locked || typeLocked"
          [attr.aria-label]="'fieldSettings.temporal.type' | translate"
          [value]="type"
          (change)="onTypeChange($event)"
        >
          <option value="xsd:date">{{ 'fieldTypes.date.label' | translate }}</option>
          <option value="xsd:time">{{ 'fieldTypes.time.label' | translate }}</option>
          <option value="xsd:dateTime">{{ 'fieldTypes.dateTime.label' | translate }}</option>
        </select></label
      >
      <label
        >{{ 'fieldSettings.temporal.precision' | translate
        }}<select
          name="granularity"
          [attr.aria-invalid]="errors.has('granularity') || null"
          [attr.aria-describedby]="errors.has('granularity') ? 'vc-granularity-error' : null"
          [disabled]="locked || precisionLocked"
          [attr.aria-label]="'fieldSettings.temporal.precision' | translate"
          (change)="onGranularityChange($event)"
        >
          @for (value of granularities; track value) {
            <option [value]="value" [selected]="value === granularity">
              {{ 'fieldSettings.temporal.granularity.' + value | translate }}
            </option>
          }
        </select></label
      >
      @if (type !== 'xsd:date') {
        <label class="check"
          ><input
            spellcheck="false"
            type="checkbox"
            name="timezone"
            [attr.aria-invalid]="errors.has('timezoneEnabled') || null"
            [attr.aria-describedby]="errors.has('timezoneEnabled') ? 'vc-timezoneEnabled-error' : null"
            [disabled]="locked || precisionLocked || granularity === 'day'"
            [checked]="timezoneEnabled"
            (change)="onTimezoneChange($event)"
          />{{ 'fieldSettings.temporal.showTimezone' | translate }}</label
        >
      }
    </fieldset>
  `,
  styles: [
    `
      @use '@org.metadatacenter/cedar-design-tokens/authoring';
      @use '@org.metadatacenter/cedar-design-tokens/controls';
      @use '@org.metadatacenter/cedar-design-tokens/spacing';

      :host {
        display: block;
        min-width: 0;
        width: 100%;
      }
      .settings-fields {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 150px), 1fr));
        align-items: start;
        gap: var(--cedar-space-2);
        border: 0;
        margin: 0;
        padding: 0;
        min-width: 0;
        width: 100%;
      }
      label {
        display: flex;
        flex-direction: column;
        @include spacing.apply(gap, compact);
        @include authoring.label-text;
        min-width: 0;
        max-width: 100%;
      }
      select {
        width: 100%;
        min-width: 0;
        box-sizing: border-box;
        @include authoring.compact-control;
        @include authoring.select-arrow;
      }
      .check {
        flex-direction: row;
        align-items: center;
        align-self: end;
        gap: var(--cedar-space-2);
        min-height: var(--cedar-control-height, var(--cedar-control-height-default));
        @include controls.choice-text;
      }
      .check input {
        width: auto;
        min-height: 0;
        @include controls.native-choice;
      }
    `,
  ],
})
export class TemporalRulesComponent {
  @Input() type: TemporalDatatype = 'xsd:date';
  @Input() granularity: TemporalGranularity = 'day';
  @Input() timezoneEnabled = false;
  @Input() locked = false;
  @Input() typeLocked = false;
  @Input() precisionLocked = false;
  @Input() errors: ReadonlyMap<string, string> = new Map();

  readonly typeChange = output<TemporalDatatype>();
  readonly granularityChange = output<TemporalGranularity>();
  readonly timezoneChange = output<boolean>();

  get granularities(): readonly TemporalGranularity[] {
    return TemporalDefaultPolicy.granularitiesFor(this.type);
  }

  protected onTypeChange(event: Event): void {
    this.typeChange.emit((event.target as HTMLSelectElement).value as TemporalDatatype);
  }

  protected onGranularityChange(event: Event): void {
    this.granularityChange.emit((event.target as HTMLSelectElement).value as TemporalGranularity);
  }

  protected onTimezoneChange(event: Event): void {
    this.timezoneChange.emit((event.target as HTMLInputElement).checked);
  }
}
