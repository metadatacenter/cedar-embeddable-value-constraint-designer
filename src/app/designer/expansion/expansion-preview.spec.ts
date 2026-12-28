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

  it('does not page without a result or beyond the last row and clamps a short previous page', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 12));
    const state = new ExpansionPreviewState(signal(ready(expand)));
    expect(state.hasPrevious()).toBe(false);
    expect(state.hasNext()).toBe(false);
    state.previous();
    state.next();
    expect(expand).not.toHaveBeenCalled();
    await state.load(7);
    expect(state.hasPrevious()).toBe(true);
    expect(state.hasNext()).toBe(false);
    state.next();
    expect(expand).toHaveBeenCalledTimes(1);
    state.previous();
    expect(expand.mock.calls[1]?.[0].offset).toBe(0);
  });

  it('restarts the typing delay and cancels it on apply, refresh or reset', async () => {
    vi.useFakeTimers();
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const state = new ExpansionPreviewState(signal(ready(expand, { includeInactive: true })));
    state.setFilter('a');
    await vi.advanceTimersByTimeAsync(200);
    state.setFilter('  ab ');
    await vi.advanceTimersByTimeAsync(150);
    expect(expand).not.toHaveBeenCalled();
    state.applyFilter();
    expect(vi.getTimerCount()).toBe(0);
    expect(state.appliedFilter()).toBe('ab');
    state.applyFilter();
    expect(expand).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    state.applyFilter();
    expect(expand).toHaveBeenCalledTimes(1);
    state.setFilter(' cd ');
    state.refresh();
    expect(state.appliedFilter()).toBe('cd');
    expect(vi.getTimerCount()).toBe(0);
    state.setActiveOnly(true);
    state.setFilter('ef');
    state.reset();
    await vi.advanceTimersByTimeAsync(400);
    expect(expand).toHaveBeenCalledTimes(3);
    expect(state.appliedFilter()).toBe('');
    expect(state.activeOnly()).toBe(false);
    expect(state.phase()).toBe('idle');
  });

  it('clears the old page on failure and clears that failure on retry or reset', async () => {
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const source = signal<PreviewSource | null>(null);
    const state = new ExpansionPreviewState(source);
    expect(state.ready()).toBeNull();
    await state.load(0);
    source.set(ready(expand));
    expect(state.stale()).toBe(false);
    await state.load(0);
    expand.mockRejectedValueOnce(new ExpansionFailure(403, 'Denied'));
    await state.load(0);
    expect(state.page()).toBeNull();
    expect(state.failure()?.httpStatus).toBe(403);
    state.applyFilter();
    expect(state.phase()).toBe('loading');
    expect(state.failure()).toBeNull();
    await vi.waitFor(() => expect(state.phase()).toBe('done'));
    expand.mockRejectedValueOnce(new Error());
    await state.load(0);
    state.reset();
    expect(state.failure()).toBeNull();
  });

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
    expect(state.ready()).toBeNull();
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

  it('keeps the new export cancellable if an earlier download finishes after reset', async () => {
    const first = deferred();
    const second = deferred();
    const expand = vi.fn<Expander>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.saver = vi.fn();
    const old = state.download('csv');
    state.reset();
    const current = state.download('json');
    first.reject(new Error('late failure'));
    await old;
    expect(state.exportPhase()).toBe('exporting');
    state.reset();
    expect(expand.mock.calls[1]?.[1]?.aborted).toBe(true);
    second.reject(new Error('cancelled'));
    await current;
    expect(state.exportPhase()).toBe('idle');
  });

  it('keeps a late failure from replacing the new page or marking it stale', async () => {
    const pending = deferred();
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const source = signal<PreviewSource | null>(ready(expand));
    const state = new ExpansionPreviewState(source);
    await state.load(0);
    expand.mockReturnValueOnce(pending.promise);
    const old = state.load(0);
    source.set(ready(expand, { key: 'updated' }));
    expect(state.stale()).toBe(false);
    const latest = state.load(0);
    await latest;
    pending.reject(new ExpansionFailure(409, 'Old'));
    await old;
    expect(state.loadedKey()).toBe('updated');
    expect(state.stale()).toBe(false);
    expect(state.phase()).toBe('done');
    expect(state.failure()).toBeNull();
    source.set(null);
    expect(state.stale()).toBe(false);
  });

  it('clears the previous download on another download, a reload and a reset', async () => {
    const expand = vi.fn<Expander>(async (q) => {
      if (q.offset !== 0) throw new Error('Read past the last row');
      return page(q, 1);
    });
    const state = new ExpansionPreviewState(signal(ready(expand)));
    state.saver = vi.fn();
    await state.download('csv');
    expect(state.exportResult()?.total).toBe(1);
    const retry = state.download('json');
    expect(state.exportResult()).toBeNull();
    await retry;
    expect(expand.mock.calls[0]?.[1]?.aborted).toBe(false);
    await state.load(0);
    expect(state.exportResult()).toBeNull();
    expect(state.exportPhase()).toBe('idle');
    await state.download('csv');
    state.reset();
    expect(state.exportResult()).toBeNull();
  });

  it('clears a previous comparison on failure and its error on retry or reset', async () => {
    const state = new VersionDiffState();
    const target = { id: 'v2', against: 'v1', diff: vi.fn(async () => ({ afterTotal: 1 })) };
    await state.compare(target);
    expect(state.result()?.afterTotal).toBe(1);
    target.diff.mockRejectedValueOnce(new Error('offline'));
    await state.compare(target);
    expect(state.result()).toBeNull();
    expect(state.failure()).not.toBeNull();
    const retry = state.compare(target);
    expect(state.failure()).toBeNull();
    await retry;
    target.diff.mockRejectedValueOnce(new Error('offline'));
    await state.compare(target);
    state.reset();
    expect(state.failure()).toBeNull();
  });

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
    const expand = vi
      .fn<Expander>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async (q) => page(q, 1));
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
    const expand = vi.fn<Expander>().mockReturnValueOnce(pending.promise);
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

it('cancels an in-flight export when a new preview page is loaded', async () => {
  let rejectExport!: (reason: unknown) => void;
  let exportSignal: AbortSignal | undefined;
  const expand = vi.fn<Expander>((query, signal) => {
    if (query.limit > 50) {
      exportSignal = signal;
      return new Promise((_, reject) => (rejectExport = reject));
    }
    return Promise.resolve(page(query, 1));
  });
  const state = new ExpansionPreviewState(signal(ready(expand)));
  state.saver = vi.fn();

  const downloading = state.download('csv');
  expect(state.exportPhase()).toBe('exporting');
  expect(exportSignal?.aborted).toBe(false);

  await state.load(0);
  expect(exportSignal?.aborted).toBe(true);
  expect(state.exportPhase()).toBe('idle');
  expect(state.exportResult()).toBeNull();

  rejectExport(new Error('aborted'));
  await downloading;
  expect(state.exportPhase()).toBe('idle');
  expect(state.saver).not.toHaveBeenCalled();
});

it('clears loadedKey on a failed load so stale stays false until a load succeeds', async () => {
  const expand = vi
    .fn<Expander>()
    .mockRejectedValueOnce(new ExpansionFailure(503, 'Down'))
    .mockImplementationOnce(async (q) => page(q, 1));
  const source = signal<PreviewSource | null>(ready(expand, { key: 'v1' }));
  const state = new ExpansionPreviewState(source);

  await state.load(0);
  expect(state.phase()).toBe('failed');
  expect(state.loadedKey()).toBeNull();
  source.set(ready(expand, { key: 'v2' }));
  expect(state.stale()).toBe(false);

  await state.load(0);
  expect(state.loadedKey()).toBe('v2');
  source.set(ready(expand, { key: 'v3' }));
  expect(state.stale()).toBe(true);
});

it('cancels a pending debounced filter reload when toggling activeOnly', async () => {
  vi.useFakeTimers();
  try {
    const expand = vi.fn<Expander>(async (q) => page(q, 1));
    const state = new ExpansionPreviewState(signal(ready(expand, { includeInactive: true })));
    await state.load(0);
    expand.mockClear();

    state.setFilter('  melanoma  ');
    state.setActiveOnly(true);
    await vi.waitFor(() => expect(expand).toHaveBeenCalledTimes(1));
    expect(state.appliedFilter()).toBe('melanoma');
    expect(expand.mock.calls[0]?.[0]).toMatchObject({ filter: 'melanoma', activeOnly: true });

    await vi.advanceTimersByTimeAsync(500);
    expect(expand).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it('resets VersionDiffState when target.diff callback changes and reports whether it reset', async () => {
  const firstDiff = vi.fn(async () => ({ status: 'complete', addedCount: 1 }));
  const secondDiff = vi.fn(async () => ({ status: 'complete', addedCount: 2 }));
  const state = new VersionDiffState();
  const target = { id: 'v2', against: 'v1', lang: 'en', diff: firstDiff };

  await state.compare(target);
  expect(state.retarget(target)).toBe(false);
  expect(state.phase()).toBe('done');

  expect(state.retarget({ ...target, diff: secondDiff })).toBe(true);
  expect(state.phase()).toBe('idle');
  expect(state.result()).toBeNull();
});

it('extracts structured HTTP status and server message from host errors and blocks stale paging or export', async () => {
  const hostError = Object.assign(new Error('Request failed'), { status: 403, serverMessage: 'Forbidden by host' });
  const expand = vi
    .fn<Expander>()
    .mockRejectedValueOnce(hostError)
    .mockImplementationOnce(async (q) => page(q, 120));
  const source = signal<PreviewSource | null>(ready(expand, { key: 'v1' }));
  const state = new ExpansionPreviewState(source);
  state.saver = vi.fn();

  await state.load(0);
  expect(state.failure()).toEqual({ httpStatus: 403, detail: 'Forbidden by host' });

  await state.load(0);
  expect(state.stale()).toBe(false);
  source.set(ready(expand, { key: 'v2' }));
  expect(state.stale()).toBe(true);

  const callsBefore = expand.mock.calls.length;
  state.next();
  state.previous();
  await state.download('csv');
  expect(expand.mock.calls.length).toBe(callsBefore);
  expect(state.saver).not.toHaveBeenCalled();
});
