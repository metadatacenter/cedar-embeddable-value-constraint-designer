import { describe, expect, it } from 'vitest';
import { PickerCoordinator } from './picker-coordinator';

describe('which reply the picker still wants', () => {
  it('wants a reply while its operation is the latest and the question has not changed', () => {
    const state = new PickerCoordinator();
    let question = 'melanoma';
    const search = state.begin('search', () => question);
    expect(search.current()).toBe(true);
    expect(search.signal.aborted).toBe(false);
    question = 'melanom';
    expect(search.current()).toBe(false);
  });

  it('cancels and forgets the earlier operation of the same kind, and leaves other kinds alone', () => {
    const state = new PickerCoordinator();
    const first = state.begin('search', () => 'q');
    const page = state.begin('page', () => 'q');
    const second = state.begin('search', () => 'q');
    expect(first.signal.aborted).toBe(true);
    expect(first.current()).toBe(false);
    expect(second.current()).toBe(true);
    expect(page.current()).toBe(true);
  });

  it('reports each operation as pending until it finishes or fails, and ignores a late one', () => {
    const state = new PickerCoordinator();
    const search = state.begin('search', () => 'q');
    const page = state.begin('page', () => 'q');
    expect(state.report).toEqual([
      { scope: 'search', status: 'pending' },
      { scope: 'page', status: 'pending' },
    ]);
    search.finish();
    page.fail();
    expect(state.report).toEqual([
      { scope: 'search', status: 'ready' },
      { scope: 'page', status: 'error' },
    ]);
    const stale = state.begin('history', () => 'q');
    state.begin('history', () => 'q');
    stale.finish();
    stale.fail();
    expect(state.report.find((operation) => operation.scope === 'history')?.status).toBe('pending');
  });

  it('cancels everything on a reset and stays usable after it', () => {
    const state = new PickerCoordinator();
    const search = state.begin('search', () => 'q');
    state.reset();
    expect(search.signal.aborted).toBe(true);
    expect(search.current()).toBe(false);
    expect(state.report).toEqual([]);
    expect(state.active).toBe(true);
    expect(state.begin('search', () => 'q').current()).toBe(true);
  });

  it('wants no reply once disposed, and records no new operation', () => {
    const state = new PickerCoordinator();
    const search = state.begin('search', () => 'q');
    state.dispose();
    expect(state.active).toBe(false);
    expect(search.signal.aborted).toBe(true);
    const late = state.begin('search', () => 'q');
    expect(late.current()).toBe(false);
    late.finish();
    expect(state.report).toEqual([]);
  });
});
