import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { getIcon, iconStyle } from '@org.metadatacenter/cedar-design-tokens/icons';

interface CachedIcon {
  readonly name: string;
  readonly body: SafeHtml;
}

const iconCache = new WeakMap<DomSanitizer, Map<string, CachedIcon>>();

function cachedIcon(sanitizer: DomSanitizer, name: string): CachedIcon {
  let byName = iconCache.get(sanitizer);
  if (!byName) {
    byName = new Map();
    iconCache.set(sanitizer, byName);
  }
  let entry = byName.get(name);
  if (!entry) {
    const def = getIcon(name);
    // Only geometry from the shared, build-validated registry is trusted.
    entry = { name: def.name, body: sanitizer.bypassSecurityTrustHtml(def.body) };
    byName.set(name, entry);
  }
  return entry;
}

@Component({
  selector: 'cetp-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    [attr.viewBox]="style.viewBox"
    [attr.width]="style[size()]"
    [attr.height]="style[size()]"
    fill="none"
    stroke="currentColor"
    [attr.stroke-width]="style.strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    [attr.data-cedar-icon]="resolved().name"
    [innerHTML]="resolved().body"
  ></svg>`,
  styles: [
    ':host { display: inline-flex; align-items: center; justify-content: center; vertical-align: middle; } svg { display: block; }',
  ],
})
export class Icon {
  readonly name = input('artifact-field');
  readonly size = input<'small' | 'default' | 'large'>('default');

  readonly style = iconStyle;
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly resolved = computed(() => cachedIcon(this.sanitizer, this.name()));
}
