import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Localizer, SERVER_LANGUAGE } from '../../i18n/localization';
import { Icon } from '../../icon';
import { DIFF_SECTIONS, type DiffSection, type DiffTarget, TERM_SECTIONS, VersionDiffState } from './version-diff';

/**
 * The Version tab's comparison of a saved revision with its previous version: the terms added,
 * removed and newly obsolete, and the labels changed. Hierarchy path changes are left out, since a
 * reorganized hierarchy changes many paths without changing what the value constraint admits.
 */
@Component({
  selector: 'cevcd-version-diff',
  imports: [Icon, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './version-diff.component.html',
})
export class VersionDiffComponent {
  private readonly localizer = inject(Localizer);

  readonly state = input.required<VersionDiffState>();
  readonly target = input.required<DiffTarget>();

  readonly termSections = TERM_SECTIONS;
  readonly serverLanguage = SERVER_LANGUAGE;

  /** The sections the author has opened. A closed section draws none of its rows. */
  readonly openSections = signal<ReadonlySet<DiffSection>>(new Set());

  constructor() {
    // A comparison made for another pair of revisions is not shown for this one.
    effect(() => {
      const target = this.target();
      untracked(() => this.state().retarget(target));
    });
  }

  /** The count of each section, and whether every displayed count is zero. */
  readonly counts = computed(() => {
    const diff = this.state().result();
    if (!diff) return null;
    const of: Record<DiffSection, number> = {
      added: diff.addedCount,
      removed: diff.removedCount,
      newlyObsolete: diff.newlyObsoleteCount,
      labelsChanged: diff.labelsChangedCount,
    };
    return { of, none: DIFF_SECTIONS.every((section) => of[section] === 0) };
  });

  /** The longest list the answer holds, which a truncated answer cut each list to. */
  readonly shownPerSection = computed(() => {
    const diff = this.state().result();
    if (!diff) return 0;
    return Math.max(diff.added.length, diff.removed.length, diff.newlyObsolete.length, diff.labelsChanged.length);
  });

  /** A count, grouped the way the active language groups digits. */
  formatCount(value: number): string {
    return this.localizer.number(value);
  }

  compare(): void {
    void this.state().compare(this.target());
  }

  isOpen(section: DiffSection): boolean {
    return this.openSections().has(section);
  }

  onToggle(section: DiffSection, event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    this.openSections.update((current) => {
      const next = new Set(current);
      if (open) next.add(section);
      else next.delete(section);
      return next;
    });
  }
}
