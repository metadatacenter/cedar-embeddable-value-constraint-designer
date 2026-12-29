import { computed, Signal, signal } from '@angular/core';
import type { ExpandValueConstraintQuery, ValueConstraintExpansionResponse } from '../../cevcd-public-api';
import {
  collectExport,
  EXPORT_ROW_LIMIT,
  type Expander,
  ExpansionFailure,
  type ExpansionExport,
  exportToJson,
  membersToCsv,
  PREVIEW_PAGE_SIZE,
  readExpansion,
  saveFile,
} from './value-constraint-expansion';

/** How long typing in the filter waits before it asks the server again. */
const FILTER_DELAY_MS = 300;

/** What every request for one draft's terms shares. */
export type PreviewQuery = Pick<
  ExpandValueConstraintQuery,
  'valueConstraints' | 'id' | 'version' | 'unsavedChanges' | 'lang'
>;

/** A draft the Preview tab can expand, with what expanding it takes. */
export interface PreviewReady {
  /** Identifies the rules and language a page was loaded for, so a change marks the page stale. */
  readonly key: string;
  readonly query: PreviewQuery;
  /** Whether the draft admits obsolete terms, which is when `Active terms only` narrows anything. */
  readonly includeInactive: boolean;
  readonly expand: Expander;
  /** The stem of a downloaded file's name. */
  readonly fileStem: string;
}

/** A draft the Preview tab cannot expand, and the translation key of the reason. */
export interface PreviewBlocked {
  readonly blockedKey: string;
}

export type PreviewSource = PreviewReady | PreviewBlocked;

export type LoadPhase = 'idle' | 'loading' | 'failed' | 'done';

/** Why a request failed, as the panel states it. */
export interface LoadFailure {
  readonly httpStatus: number | null;
  /** The server's own words, which are English. */
  readonly detail: string | null;
}

export type ExportFormat = 'csv' | 'json';

/**
 * The Preview tab's state. The designer holds it, so a page, its filter and a download's outcome
 * survive a change of tab. A page loaded for rules that have since changed is stale: it stays in
 * view, marked so, until the author refreshes it or opens the tab again.
 */
export class ExpansionPreviewState {
  /** The filter as typed. */
  readonly filterText = signal('');
  /** The filter the shown page was asked for. */
  readonly appliedFilter = signal('');
  readonly activeOnly = signal(false);
  readonly phase = signal<LoadPhase>('idle');
  readonly page = signal<ValueConstraintExpansionResponse | null>(null);
  readonly failure = signal<LoadFailure | null>(null);
  /** The key of the rules the shown page was loaded for. */
  readonly loadedKey = signal<string | null>(null);
  readonly exportPhase = signal<'idle' | 'exporting' | 'failed' | 'done'>('idle');
  readonly exportResult = signal<ExpansionExport | null>(null);

  /** Offers a finished download to the browser. Replaced in tests, which have no downloads. */
  saver: (name: string, text: string, type: string) => void = saveFile;

  readonly ready = computed<PreviewReady | null>(() => {
    const source = this.source();
    return source !== null && 'expand' in source ? source : null;
  });

  readonly stale = computed(() => {
    const ready = this.ready();
    const loaded = this.loadedKey();
    return ready !== null && loaded !== null && loaded !== ready.key && this.phase() !== 'loading';
  });

  private run = 0;
  private exportRun = 0;
  private controller: AbortController | null = null;
  private exportController: AbortController | null = null;
  private filterTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(readonly source: Signal<PreviewSource | null>) {}

  /**
   * Opening the tab loads the first page, unless the shown page is already for these rules. A
   * request that failed is tried again.
   */
  activate(): void {
    const ready = this.ready();
    if (!ready) return;
    const phase = this.phase();
    if (this.loadedKey() !== ready.key || phase === 'idle' || phase === 'failed') this.refresh();
  }

  /** Loads the first page again, with the filter as typed. */
  refresh(): void {
    this.cancelFilterTimer();
    this.appliedFilter.set(this.filterText().trim());
    void this.load(0);
  }

  /** Typing waits a moment before it asks the server, so each keystroke is not a request. */
  setFilter(text: string): void {
    this.filterText.set(text);
    this.cancelFilterTimer();
    this.filterTimer = setTimeout(() => this.applyFilter(), FILTER_DELAY_MS);
  }

  /** Asks for the filter as typed now, unless the shown or pending page already answers it. */
  applyFilter(): void {
    this.cancelFilterTimer();
    const typed = this.filterText().trim();
    const phase = this.phase();
    if (typed === this.appliedFilter() && (phase === 'loading' || (phase === 'done' && !this.stale()))) return;
    this.appliedFilter.set(typed);
    void this.load(0);
  }

  setActiveOnly(value: boolean): void {
    this.activeOnly.set(value);
    this.cancelFilterTimer();
    this.appliedFilter.set(this.filterText().trim());
    void this.load(0);
  }

  readonly hasPrevious = computed(() => (this.page()?.offset ?? 0) > 0);

  readonly hasNext = computed(() => {
    const page = this.page();
    return page !== null && page.offset + page.members.length < page.total;
  });

  previous(): void {
    const page = this.page();
    if (page && !this.stale()) void this.load(Math.max(0, page.offset - PREVIEW_PAGE_SIZE));
  }

  next(): void {
    const page = this.page();
    if (page && this.hasNext() && !this.stale()) void this.load(page.offset + page.members.length);
  }

  /** Forgets every page and download, for another value constraint or one that is no longer controlled-term. */
  reset(): void {
    this.run++;
    this.controller?.abort();
    this.controller = null;
    this.cancelExport();
    this.cancelFilterTimer();
    this.filterText.set('');
    this.appliedFilter.set('');
    this.activeOnly.set(false);
    this.phase.set('idle');
    this.page.set(null);
    this.failure.set(null);
    this.loadedKey.set(null);
  }

  private cancelExport(): void {
    this.exportRun++;
    this.exportController?.abort();
    this.exportController = null;
    this.exportPhase.set('idle');
    this.exportResult.set(null);
  }

  dispose(): void {
    this.reset();
  }

  /** What every request asks for, apart from its page. */
  private request(ready: PreviewReady): Omit<ExpandValueConstraintQuery, 'limit' | 'offset'> {
    const filter = this.appliedFilter();
    return {
      ...ready.query,
      ...(filter ? { filter } : {}),
      activeOnly: ready.includeInactive && this.activeOnly(),
    };
  }

  async load(offset: number): Promise<void> {
    const ready = this.ready();
    if (!ready) return;
    const run = ++this.run;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.phase.set('loading');
    this.failure.set(null);
    this.cancelExport();
    try {
      const raw = await ready.expand({ ...this.request(ready), limit: PREVIEW_PAGE_SIZE, offset }, controller.signal);
      if (run !== this.run) return;
      this.page.set(readExpansion(raw));
      this.loadedKey.set(ready.key);
      this.phase.set('done');
    } catch (failure) {
      if (run !== this.run) return;
      this.page.set(null);
      this.loadedKey.set(null);
      this.failure.set(loadFailure(failure));
      this.phase.set('failed');
    } finally {
      if (run === this.run) {
        this.controller = null;
      }
    }
  }

  /**
   * Downloads the matching terms, up to `EXPORT_ROW_LIMIT` of them, as the shown page's filter
   * narrows them. The outcome stays beside the buttons, so a download cut short says so.
   */
  async download(format: ExportFormat): Promise<void> {
    const ready = this.ready();
    if (!ready || this.stale() || this.exportPhase() === 'exporting') return;
    const run = ++this.exportRun;
    this.exportController?.abort();
    const controller = new AbortController();
    this.exportController = controller;
    this.exportPhase.set('exporting');
    this.exportResult.set(null);
    try {
      const result = await collectExport(ready.expand, this.request(ready), EXPORT_ROW_LIMIT, controller.signal);
      if (run !== this.exportRun) return;
      this.exportResult.set(result);
      if (result.status === 'complete') {
        if (format === 'csv') this.saver(`${ready.fileStem}-terms.csv`, membersToCsv(result.members), 'text/csv');
        else this.saver(`${ready.fileStem}-terms.json`, exportToJson(result), 'application/json');
      }
      this.exportPhase.set('done');
    } catch {
      if (run !== this.exportRun) return;
      this.exportPhase.set('failed');
    } finally {
      if (run === this.exportRun) this.exportController = null;
    }
  }

  private cancelFilterTimer(): void {
    if (this.filterTimer !== null) clearTimeout(this.filterTimer);
    this.filterTimer = null;
  }
}

/** A failure as the panel states it: the server's status and words where it gave them. */
export function loadFailure(failure: unknown): LoadFailure {
  if (failure instanceof ExpansionFailure) {
    return { httpStatus: failure.httpStatus, detail: failure.detail };
  }
  if (failure && typeof failure === 'object') {
    const record = failure as Record<string, unknown>;
    const rawStatus = typeof record['httpStatus'] === 'number' ? record['httpStatus'] : record['status'];
    const httpStatus =
      typeof rawStatus === 'number' && Number.isInteger(rawStatus) && rawStatus >= 100 && rawStatus <= 599
        ? rawStatus
        : null;
    const nested = (value: unknown): Record<string, unknown> | null =>
      value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
    const data = nested(record['data']);
    const err = nested(record['error']);
    const candidates = [
      record['detail'],
      record['serverMessage'],
      data?.['message'],
      data?.['errorMessage'],
      err?.['message'],
      err?.['errorMessage'],
    ];
    const found = candidates.find(
      (candidate): candidate is string => typeof candidate === 'string' && !!candidate.trim(),
    );
    return { httpStatus, detail: found ? found.trim() : null };
  }
  return { httpStatus: null, detail: null };
}
