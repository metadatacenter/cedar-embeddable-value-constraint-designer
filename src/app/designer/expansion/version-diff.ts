import { signal } from '@angular/core';
import type { ValueConstraintDiffResponse } from '../../cevcd-public-api';
import { type LoadFailure, loadFailure, type LoadPhase } from './expansion-preview';
import { readDiff } from './value-constraint-expansion';

/** The lists the Version tab shows. Hierarchy path and metadata changes stay in the answer alone. */
export const DIFF_SECTIONS = ['added', 'removed', 'newlyObsolete', 'labelsChanged'] as const;
export type DiffSection = (typeof DIFF_SECTIONS)[number];
/** The sections that list terms, as against the one that lists label changes. */
export const TERM_SECTIONS = ['added', 'removed', 'newlyObsolete'] as const;

/** A saved revision and the previous version it can be compared with. */
export interface DiffTarget {
  readonly id: string;
  readonly against: string;
  readonly lang?: string;
  readonly diff: (id: string, againstId: string, lang?: string) => Promise<unknown>;
}

/**
 * The Version tab's comparison with the previous version. The designer holds it, so a comparison
 * survives a change of tab, and forgets it for another revision.
 */
export class VersionDiffState {
  readonly phase = signal<LoadPhase>('idle');
  readonly result = signal<ValueConstraintDiffResponse | null>(null);
  readonly failure = signal<LoadFailure | null>(null);
  /** The pair and host callback the shown comparison is for. */
  private compared: string | null = null;
  private comparedDiff: DiffTarget['diff'] | null = null;
  private run = 0;

  async compare(target: DiffTarget): Promise<void> {
    const run = ++this.run;
    this.compared = pairKey(target);
    this.comparedDiff = target.diff;
    this.phase.set('loading');
    this.failure.set(null);
    try {
      const raw = await target.diff(target.id, target.against, target.lang);
      if (run !== this.run) return;
      this.result.set(readDiff(raw));
      this.phase.set('done');
    } catch (failure) {
      if (run !== this.run) return;
      this.result.set(null);
      this.failure.set(loadFailure(failure));
      this.phase.set('failed');
    }
  }

  /** Forgets a comparison made for any other pair of revisions or host callback. */
  retarget(target: DiffTarget | null): boolean {
    if (target === null || this.compared !== pairKey(target) || this.comparedDiff !== target.diff) {
      this.reset();
      return true;
    }
    return false;
  }

  reset(): void {
    this.run++;
    this.compared = null;
    this.comparedDiff = null;
    this.phase.set('idle');
    this.result.set(null);
    this.failure.set(null);
  }
}

function pairKey(target: DiffTarget): string {
  return `${target.id}\n${target.against}\n${target.lang ?? ''}`;
}
