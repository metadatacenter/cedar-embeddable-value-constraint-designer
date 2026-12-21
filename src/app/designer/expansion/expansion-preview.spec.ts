import { signal } from '@angular/core';
import { vi } from 'vitest';
import type { ExpandValueConstraintQuery, ValueConstraintExpansionResponse } from '../../cevcd-public-api';
import { ExpansionPreviewState, type PreviewSource } from './expansion-preview';
import { type Expander, ExpansionFailure } from './value-constraint-expansion';
import { VersionDiffState } from './version-diff';

const page = (q: ExpandValueConstraintQuery, total: number, extra: Partial<ValueConstraintExpansionResponse> = {}) => ({
  status: 'complete',
  total,
  totalCapped: false,
  offset: q.offset,
  limit: q.limit,
  members: Array.from({ length: Math.max(0, Math.min(q.limit, total - q.offset)) }, (_, i) => ({
    iri: `http://example.org/${q.offset + i}`,
    inactive: false,
  })),
  diagnostics: [],
  ...extra,
});

const ready = (expand: Expander, overrides: Partial<Extract<PreviewSource, { key: string }>> = {}): PreviewSource => ({
  key: 'rules-1',
  query: { valueConstraints: { values: [] }, id: null, version: null, unsavedChanges: true, lang: 'en' },
  includeInactive: false,
  expand,
  fileStem: 'neoplasms',
  ...overrides,
});

describe('ExpansionPreviewState', () => {
  afterEach(() => vi.useRealTimers());

  it('loads the first page on activation, pages forward and back, and does not reload the same rules', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 120));
    const source = signal<PreviewSource | null>(ready(expand));
    const state = new ExpansionPreviewState(source);

    state.activate();
    expect(state.phase()).toBe('loading');
    await vi.waitFor(() => expect(state.phase()).toBe('done'));
    expect(state.page()?.members).toHaveLength(50);
    expect(state.hasPrevious()).toBe(false);
    expect(state.hasNext()).toBe(true);

    state.next();
    await vi.waitFor(() => expect(state.page()?.offset).toBe(50));
    state.next();
    await vi.waitFor(() => expect(state.page()?.offset).toBe(100));
    expect(state.page()?.members).toHaveLength(20);
    expect(state.hasNext()).toBe(false);
    state.previous();
    await vi.waitFor(() => expect(state.page()?.offset).toBe(50));

    state.activate();
    expect(expand).toHaveBeenCalledTimes(4);
    expect(expand.mock.calls.map(([q]) => [q.offset, q.limit])).toEqual([
      [0, 50],
      [50, 50],
      [100, 50],
      [50, 50],
    ]);
  });

  it('marks the page stale when the rules change, and reloads them on activation', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 3));
    const source = signal<PreviewSource | null>(ready(expand));
    const state = new ExpansionPreviewState(source);
    state.activate();
    await vi.waitFor(() => expect(state.phase()).toBe('done'));
    expect(state.stale()).toBe(false);

    source.set(ready(expand, { key: 'rules-2' }));
    expect(state.stale()).toBe(true);
    state.activate();
    await vi.waitFor(() => expect(state.stale()).toBe(false));
    expect(expand).toHaveBeenCalledTimes(2);
  });

  it('waits for typing to pause before filtering, and filters at once on request', async () => {
    vi.useFakeTimers();
    const expand = vi.fn<Expander>(async (q) => page(q, 2));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.setFilter('me');
    state.setFilter('mel');
    expect(expand).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(expand).toHaveBeenCalledTimes(1);
    expect(expand.mock.calls[0]![0].filter).toBe('mel');

    state.setFilter('mela');
    state.applyFilter();
    await vi.advanceTimersByTimeAsync(0);
    expect(expand.mock.calls[1]![0].filter).toBe('mela');
    await vi.advanceTimersByTimeAsync(300);
    expect(expand).toHaveBeenCalledTimes(2);

    // Enter pressed again while the same filter is pending or shown asks nothing more.
    state.applyFilter();
    state.applyFilter();
    await vi.advanceTimersByTimeAsync(0);
    expect(expand).toHaveBeenCalledTimes(2);
  });

  it('asks for active terms only when the draft admits obsolete ones', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const source = signal<PreviewSource | null>(ready(expand));
    const state = new ExpansionPreviewState(source);
    state.setActiveOnly(true);
    await vi.waitFor(() => expect(state.phase()).toBe('done'));
    expect(expand.mock.calls[0]![0].activeOnly).toBe(false);

    source.set(ready(expand, { includeInactive: true }));
    state.setActiveOnly(true);
    await vi.waitFor(() => expect(expand).toHaveBeenCalledTimes(2));
    expect(expand.mock.calls[1]![0].activeOnly).toBe(true);
  });

  it("keeps only the latest request's answer", async () => {
    const resolvers: Array<(value: unknown) => void> = [];
    const expand = vi.fn<Expander>(() => new Promise((resolve) => resolvers.push(resolve)));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    void state.load(0);
    void state.load(50);
    resolvers[1]!(page({ offset: 50, limit: 50 } as ExpandValueConstraintQuery, 200));
    await vi.waitFor(() => expect(state.page()?.offset).toBe(50));
    resolvers[0]!(page({ offset: 0, limit: 50 } as ExpandValueConstraintQuery, 200));
    await Promise.resolve();
    expect(state.page()?.offset).toBe(50);
  });

  it('reports a failure with the HTTP status and tries again on activation', async () => {
    const expand = vi.fn<Expander>(async () => {
      throw new ExpansionFailure(503, 'Store offline.');
    });
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.activate();
    await vi.waitFor(() => expect(state.phase()).toBe('failed'));
    expect(state.failure()).toEqual({ httpStatus: 503, detail: 'Store offline.' });
    state.activate();
    await vi.waitFor(() => expect(expand).toHaveBeenCalledTimes(2));
  });

  it('downloads CSV and JSON files, and records a download the row limit cut short', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 6000));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    const saver = vi.fn();
    state.saver = saver;
    await state.download('csv');
    expect(saver).toHaveBeenCalledTimes(1);
    const [name, text, type] = saver.mock.calls[0]!;
    expect([name, type]).toEqual(['neoplasms-terms.csv', 'text/csv']);
    expect((text as string).split('\r\n')).toHaveLength(5002);
    expect(state.exportResult()).toMatchObject({ total: 6000, truncated: true, totalCapped: false });
    expect(expand.mock.calls.every(([q]) => q.limit === 200)).toBe(true);

    await state.download('json');
    const [jsonName, json, jsonType] = saver.mock.calls[1]!;
    expect([jsonName, jsonType]).toEqual(['neoplasms-terms.json', 'application/json']);
    expect(JSON.parse(json as string)).toMatchObject({ status: 'complete', total: 6000, truncated: true });
  });

  it('saves nothing for an unavailable download', async () => {
    const expand = vi.fn<Expander>(async () => ({ status: 'unavailable', members: [], diagnostics: ['why'] }));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.saver = vi.fn();
    await state.download('json');
    expect(state.saver).not.toHaveBeenCalled();
    expect(state.exportResult()?.status).toBe('unavailable');
    expect(state.exportPhase()).toBe('done');
  });

  it('does nothing for a draft it cannot expand, and forgets everything on reset', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const source = signal<PreviewSource | null>({ blockedKey: 'valueConstraint.preview.invalidRules' });
    const state = new ExpansionPreviewState(source);
    state.activate();
    expect(expand).not.toHaveBeenCalled();
    source.set(ready(expand));
    state.setFilter('x');
    state.activate();
    await vi.waitFor(() => expect(state.phase()).toBe('done'));
    state.reset();
    expect([state.phase(), state.page(), state.loadedKey(), state.filterText()]).toEqual(['idle', null, null, '']);
  });
});

describe('VersionDiffState', () => {
  it('compares a pair, forgets the comparison for another pair, and reports a failure', async () => {
    const diff = vi.fn(async () => ({ status: 'complete', addedCount: 1, added: [{ iri: 'http://x.org/a' }] }));
    const state = new VersionDiffState();
    const target = { id: 'https://repo.example.org/vc/2', against: 'https://repo.example.org/vc/1', lang: 'hu', diff };
    await state.compare(target);
    expect(diff).toHaveBeenCalledWith(target.id, target.against, 'hu');
    expect(state.phase()).toBe('done');
    expect(state.result()?.addedCount).toBe(1);

    state.retarget(target);
    expect(state.phase()).toBe('done');
    state.retarget({ ...target, lang: 'en' });
    expect([state.phase(), state.result()]).toEqual(['idle', null]);
    await state.compare(target);
    state.retarget({ ...target, against: 'https://repo.example.org/vc/0' });
    expect([state.phase(), state.result()]).toEqual(['idle', null]);

    await state.compare({ ...target, diff: async () => Promise.reject(new Error('offline')) });
    expect(state.phase()).toBe('failed');
    expect(state.failure()).toEqual({ httpStatus: null, detail: null });
  });
});

describe('superseded callbacks', () => {
  function deferred() {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((accept, refuse) => {
      resolve = accept;
      reject = refuse;
    });
    return { promise, resolve, reject };
  }

  it.each(['success', 'failure'])('discards a late comparison %s after the language changes', async (outcome) => {
    const state = new VersionDiffState();
    const pending = deferred();
    const first = { id: 'v2', against: 'v1', lang: 'en', diff: () => pending.promise };
    expect(state.phase()).toBe('idle');
    const previous = state.compare(first);
    expect(state.phase()).toBe('loading');
    const next = {
      ...first,
      lang: 'hu',
      diff: async () => ({ status: 'unavailable', totalCapped: true, truncated: true, diagnostics: ['offline'] }),
    };
    state.retarget(next);
    expect(state.phase()).toBe('idle');
    await state.compare(next);
    if (outcome === 'success') pending.resolve({ status: 'complete' });
    else pending.reject(new ExpansionFailure(503, 'Old request'));
    await previous;
    expect(state.phase()).toBe('done');
    expect(state.failure()).toBeNull();
    expect(state.result()).toMatchObject({
      status: 'unavailable',
      totalCapped: true,
      truncated: true,
      diagnostics: ['offline'],
    });
    state.retarget(next);
    expect(state.phase()).toBe('done');
    state.retarget(null);
    expect(state.result()).toBeNull();
  });

  it('reports an export failure, permits a retry and saves only the successful file', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 1)).mockRejectedValueOnce(new Error('offline'));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    const save = vi.fn();
    state.saver = save;
    expect([state.phase(), state.filterText(), state.appliedFilter(), state.activeOnly(), state.exportPhase()]).toEqual(
      ['idle', '', '', false, 'idle'],
    );
    await state.download('csv');
    expect(state.exportPhase()).toBe('failed');
    expect(state.exportResult()).toBeNull();
    expect(save).not.toHaveBeenCalled();
    await state.download('json');
    expect(state.exportPhase()).toBe('done');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toBe('neoplasms-terms.json');
  });

  it('disposes the page and ignores a late download failure after abort', async () => {
    const pending = deferred();
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.saver = vi.fn();
    state.activate();
    await vi.waitFor(() => expect(state.page()?.members).toHaveLength(1));
    expand.mockImplementationOnce(() => pending.promise);
    const download = state.download('json');
    const sent = expand.mock.calls[1]![1];
    expect(sent?.aborted).toBe(false);
    state.dispose();
    expect(sent?.aborted).toBe(true);
    expect(state.page()).toBeNull();
    expect(state.phase()).toBe('idle');
    pending.reject(new Error('late failure'));
    await download;
    expect(state.exportPhase()).toBe('idle');
    expect(state.exportResult()).toBeNull();
    expect(state.saver).not.toHaveBeenCalled();
  });

  it('cancels an export on reset and never offers the old file, even if the host ignores cancellation', async () => {
    const pending = deferred();
    const expand = vi.fn<Expander>(() => pending.promise);
    const state = new ExpansionPreviewState(signal(ready(expand)));
    const save = vi.fn();
    state.saver = save;
    const first = state.download('json');
    await state.download('csv');
    expect(expand).toHaveBeenCalledTimes(1);
    const [query, signalSent] = expand.mock.calls[0]!;
    expect(signalSent?.aborted).toBe(false);
    state.reset();
    expect(signalSent?.aborted).toBe(true);
    pending.resolve(page(query, 1));
    await first;
    expect(save).not.toHaveBeenCalled();
    expect(state.exportPhase()).toBe('idle');
    expect(state.exportResult()).toBeNull();
  });
});

it('keeps a comparison with no language until a language is requested', async () => {
  const diff = vi.fn(async () => ({ status: 'complete' }));
  const target = { id: 'v2', against: 'v1', diff };
  const state = new VersionDiffState();
  await state.compare(target);
  expect(diff).toHaveBeenCalledWith('v2', 'v1', undefined);
  state.retarget({ ...target, lang: '' });
  expect(state.phase()).toBe('done');
  state.retarget({ ...target, lang: 'en' });
  expect(state.phase()).toBe('idle');
  expect(state.result()).toBeNull();
});
