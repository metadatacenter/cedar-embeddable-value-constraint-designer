import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { countKey, Localizer, SERVER_LANGUAGE } from '../../i18n/localization';
import { answerRegistry } from '../../search/constraint-presentation';
import { ExpansionPreviewState } from './expansion-preview';
import type { ExpandedTermMember } from '../../cevcd-public-api';

/**
 * The Preview tab: one page at a time of the terms a controlled-term draft admits, with a filter,
 * paging and downloads. Its state is the designer's, so it survives a change of tab. It is drawn
 * inside the designer's shadow root and takes the designer's styles.
 */
@Component({
  selector: 'cevcd-expansion-preview',
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './expansion-preview.component.html',
})
export class ExpansionPreviewComponent {
  private readonly localizer = inject(Localizer);

  readonly state = input.required<ExpansionPreviewState>();

  readonly serverLanguage = SERVER_LANGUAGE;

  /** A term's source. An answer the draft defines itself is read from no release, so it names its registry. */
  sourceOf(member: ExpandedTermMember): string {
    const entries = this.state().ready()?.query.valueConstraints['values'];
    if (!member.version && !member.system && listedMember(entries, member))
      return answerRegistry(member.iri) ?? this.localizer.t('common.definedInList');
    return member.sourceAcronym || member.system || '';
  }

  /** The reason the draft cannot be expanded, as a translation key, or null when it can. */
  readonly blockedKey = computed(() => {
    const source = this.state().source();
    return source !== null && 'blockedKey' in source ? source.blockedKey : null;
  });

  /** Which rows the shown page holds, out of how many match. */
  readonly range = computed(() => {
    const page = this.state().page();
    if (!page || page.status !== 'complete' || page.members.length === 0) return null;
    return this.localizer.t(countKey('valueConstraint.preview.range', page.total), {
      from: page.offset + 1,
      to: page.offset + page.members.length,
      total: page.total,
    });
  });

  /**
   * What a finished download says about the rows it left out, or null when it holds them all. The
   * server's safety limit and the download's own limit are told apart.
   */
  readonly exportShortfall = computed(() => {
    const result = this.state().exportResult();
    if (!result || result.status !== 'complete' || !result.truncated) return null;
    if (result.totalCapped) {
      return this.localizer.t('valueConstraint.preview.exportCapped', {
        rows: result.members.length,
        limit: result.total,
      });
    }
    return this.localizer.t(countKey('valueConstraint.preview.exportTruncated', result.total), {
      rows: result.members.length,
      total: result.total,
    });
  });

  /** The server's safety limit, as the capped notice states it. */
  readonly cappedText = computed(() => {
    const page = this.state().page();
    return page?.totalCapped ? this.localizer.t('valueConstraint.preview.capped', { limit: page.total }) : null;
  });

  readonly failureText = computed(() => {
    const failure = this.state().failure();
    if (!failure) return null;
    return failure.httpStatus !== null
      ? this.localizer.t('valueConstraint.preview.failedStatus', { status: String(failure.httpStatus) })
      : this.localizer.t('valueConstraint.preview.failed');
  });
}

// Expansion rows carry no kind. Only an unambiguous match in the originating
// rule may be presented as a listed answer, even if the IRI is shared.
export function listedMember(entries: unknown, member: { iri: string; sourceAcronym?: string | null }): boolean {
  const matches: boolean[] = [];
  function collect(items: unknown): void {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as Record<string, unknown>;
      if (entry['type'] === 'intersection') collect(entry['of']);
      if (entry['type'] === 'reference')
        collect((entry['resolved'] as Record<string, unknown> | undefined)?.['values']);
      if (
        entry['type'] === 'class' &&
        entry['termIri'] === member.iri &&
        entry['sourceAcronym'] === member.sourceAcronym
      ) {
        matches.push(
          entry['termType'] === 'value' &&
            !entry['sourceIri'] &&
            !entry['version'] &&
            String(entry['sourceSystem'] || 'bioportal').toLowerCase() === 'bioportal',
        );
      }
    }
  }
  collect(entries);
  return matches.length > 0 && matches.every(Boolean);
}
