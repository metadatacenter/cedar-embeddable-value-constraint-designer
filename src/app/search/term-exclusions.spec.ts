import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideLocalization } from '../i18n/localization';
import { TermExclusions } from './term-exclusions';
import { TerminologyClient } from './terminology-client';
import type { ClassHit, SearchQuery, SearchResponse } from './search-types';

const DOID = { sourceSystem: 'bioportal', sourceAcronym: 'DOID' };
const hit = (id: string, termLabel: string, extra: Partial<ClassHit> = {}): ClassHit => ({
  type: 'class',
  ...DOID,
  termIri: `http://doid/${id}`,
  termType: 'class',
  termLabel,
  obsolete: false,
  hasChildren: false,
  descendantCount: 0,
  ...extra,
});
const answer = (hits: readonly ClassHit[], version?: string): SearchResponse =>
  ({
    query: '',
    sources: [{ ...DOID, served: 'local', pinnable: true, ...(version ? { version: { id: version } } : {}) }],
    results: { class: { totalCount: hits.length, countCapped: false, page: 1, pageSize: 8, collection: hits } },
  }) as SearchResponse;

describe('the terms an ontology constraint leaves out', () => {
  const search = vi.fn<(request: SearchQuery, signal?: AbortSignal) => Promise<SearchResponse>>();
  let fixture: ComponentFixture<TermExclusions>;
  let added: string[];
  let typed: string[];

  beforeEach(() => {
    vi.useFakeTimers();
    search.mockReset().mockResolvedValue(answer([hit('1', 'asthma'), hit('2', 'chronic asthma')]));
    added = [];
    typed = [];
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.useRealTimers();
  });

  async function setup(inputs: Record<string, unknown> = {}): Promise<HTMLInputElement> {
    TestBed.configureTestingModule({
      providers: [provideLocalization(), { provide: TerminologyClient, useValue: { search } }],
    });
    fixture = TestBed.createComponent(TermExclusions);
    for (const [name, value] of Object.entries({
      key: 0,
      exclusions: [],
      source: DOID,
      endpoint: 'https://terms.example/',
      ...inputs,
    }))
      fixture.componentRef.setInput(name, value);
    fixture.componentInstance.added.subscribe((iri) => added.push(iri));
    fixture.componentInstance.typedChange.subscribe((text) => {
      typed.push(text);
      fixture.componentRef.setInput('typed', text);
    });
    document.body.append(fixture.nativeElement as HTMLElement);
    await settle();
    return (fixture.nativeElement as HTMLElement).querySelector('input')!;
  }
  async function settle(ms = 0): Promise<void> {
    fixture.detectChanges();
    await vi.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  }
  async function type(box: HTMLInputElement, text: string, wait = 300): Promise<void> {
    box.focus();
    box.value = text;
    box.dispatchEvent(new Event('input'));
    await settle(wait);
  }
  function press(box: HTMLInputElement, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    box.dispatchEvent(event);
    return event;
  }
  const component = () => fixture.componentInstance;

  it('asks the constraint’s own ontology and release, once typing pauses', async () => {
    const box = await setup({ release: 'hash-1' });
    await type(box, 'as', 100);
    await type(box, 'asthma', 100);
    expect(search).not.toHaveBeenCalled();
    await settle(300);
    expect(search).toHaveBeenCalledOnce();
    expect(search.mock.calls[0]![0]).toMatchObject({
      query: 'asthma',
      types: ['class'],
      sources: [{ sourceAcronym: 'DOID', version: { id: 'hash-1' } }],
    });
  });

  it('asks nothing for one letter, an address, or without a server', async () => {
    let box = await setup();
    await type(box, 'a');
    await type(box, 'http://doid/9');
    expect(search).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    box = await setup({ endpoint: null });
    await type(box, 'asthma');
    expect(search).not.toHaveBeenCalled();
  });

  it('takes addresses alone where terms cannot be found by name', async () => {
    const box = await setup({ named: false });
    expect(box.getAttribute('role')).toBeNull();
    await type(box, 'asthma');
    expect(search).not.toHaveBeenCalled();
    press(box, 'Enter');
    // The table refuses what is not an address, and says so.
    expect(added).toEqual(['asthma']);
  });

  it('excludes the highlighted term on Enter, and empties the list', async () => {
    const box = await setup();
    await type(box, 'asth');
    expect(component()['open']()).toBe(true);
    press(box, 'ArrowDown');
    press(box, 'Enter');
    expect(added).toEqual(['http://doid/2']);
    expect(component()['open']()).toBe(false);
  });

  it('moves the highlight round the list, and back up from nothing highlighted', async () => {
    const box = await setup();
    await type(box, 'asth');
    press(box, 'ArrowUp');
    expect(component()['active']()).toBe(1);
    press(box, 'ArrowDown');
    expect(component()['active']()).toBe(0);
    component()['active'].set(-1);
    press(box, 'ArrowUp');
    expect(component()['active']()).toBe(1);
  });

  it('waits for the answer when Enter comes before it', async () => {
    const box = await setup();
    let reply: (value: SearchResponse) => void = () => undefined;
    search.mockReturnValue(new Promise((resolve) => (reply = resolve)));
    await type(box, 'asthma', 0);
    press(box, 'Enter');
    expect(search).toHaveBeenCalledOnce();
    expect(added).toEqual([]);
    reply(answer([hit('1', 'asthma')]));
    await settle();
    // The list opens under the box, and the next Enter takes from it.
    expect(added).toEqual([]);
    press(box, 'Enter');
    expect(added).toEqual(['http://doid/1']);
  });

  it('says what it could not read as an address, when no term has the name', async () => {
    const box = await setup();
    search.mockResolvedValue(answer([]));
    await type(box, 'nothing');
    press(box, 'Enter');
    expect(added).toEqual(['nothing']);
  });

  it('names a term already excluded rather than taking the next one down', async () => {
    const box = await setup({ exclusions: ['http://doid/1'] });
    await type(box, 'Asthma');
    expect(
      component()
        ['offered']()
        .map((found) => found.termLabel),
    ).toEqual(['chronic asthma']);
    expect(component()['activeId']()).toBeNull();
    press(box, 'Enter');
    // The table answers that this one is already excluded.
    expect(added).toEqual(['http://doid/1']);
  });

  it('identifies the term typed in full, for a Done pressed before Enter', async () => {
    const box = await setup();
    await type(box, 'chronic asthma');
    press(box, 'Escape');
    expect(component().identified()?.termIri).toBe('http://doid/2');
    await type(box, 'chronic asthm', 0);
    expect(component().identified()).toBeUndefined();
  });

  it('identifies no term by a name two terms share', async () => {
    const box = await setup();
    search.mockResolvedValue(answer([hit('1', 'asthma'), hit('3', 'Asthma')]));
    await type(box, 'asthma');
    press(box, 'Escape');
    expect(component().identified()).toBeUndefined();
  });

  it('uses the Escape that closes its list, and no other', async () => {
    const box = await setup();
    await type(box, 'asth');
    expect(press(box, 'Escape').defaultPrevented).toBe(true);
    expect(component()['open']()).toBe(false);
    expect(press(box, 'Escape').defaultPrevented).toBe(false);
  });

  it('leaves the keys of an input method alone', async () => {
    const box = await setup();
    await type(box, 'asth');
    expect(press(box, 'Enter', { isComposing: true }).defaultPrevented).toBe(false);
    expect(added).toEqual([]);
  });

  it('opens no list for a box focus has left, and offers it again on return', async () => {
    const box = await setup();
    await type(box, 'asthma', 0);
    box.blur();
    await settle(300);
    expect(component()['open']()).toBe(false);
    // The pause was dropped with the focus, so coming back asks.
    box.focus();
    await settle();
    expect(component()['open']()).toBe(true);
    expect(search).toHaveBeenCalledOnce();
  });

  it('drops results of another ontology, and ones no constraint can hold', async () => {
    const box = await setup();
    search.mockResolvedValue(
      answer([
        hit('1', 'asthma'),
        hit('2', 'asthma', { sourceAcronym: 'NCIT' }),
        hit('3', 'asthma', { termIri: 'not an address' }),
      ]),
    );
    await type(box, 'asth');
    expect(
      component()
        ['offered']()
        .map((found) => found.termIri),
    ).toEqual(['http://doid/1']);
  });

  it('keeps the box usable by address when the search fails', async () => {
    const box = await setup();
    search.mockRejectedValue(new Error('unavailable'));
    await type(box, 'asthma');
    expect(component()['open']()).toBe(false);
    await type(box, 'http://doid/9');
    press(box, 'Enter');
    expect(added).toEqual(['http://doid/9']);
  });

  it('shows each excluded term by its name, and by its address until that is read', async () => {
    let reply: () => void = () => undefined;
    search.mockImplementation(
      (request) =>
        new Promise((resolve) => (reply = () => resolve(answer([hit(request.query.slice(-1), 'asthma')], 'hash-1')))),
    );
    await setup({ exclusions: ['http://doid/1'], release: 'hash-1' });
    const list = (fixture.nativeElement as HTMLElement).querySelector('.exclusion')!;
    expect(list.textContent).toContain('http://doid/1');
    reply();
    await settle();
    expect(list.textContent!.replace(/\s+/g, ' ')).toContain('asthma 1');
    expect(list.getAttribute('title')).toBe('http://doid/1');
    expect(list.querySelector('button')!.getAttribute('aria-label')).toBe('Remove exclusion asthma');
  });

  it('reads the names again when the constraint moves to another release', async () => {
    search.mockImplementation((request) => {
      const release = (request.sources?.[0]?.version as { id: string }).id;
      return Promise.resolve(answer([hit('1', release === 'hash-1' ? 'asthma' : 'asthma disorder')], release));
    });
    await setup({ exclusions: ['http://doid/1'], release: 'hash-1' });
    expect(component()['nameOf']('http://doid/1')).toBe('asthma');
    fixture.componentRef.setInput('release', 'hash-2');
    await settle();
    expect(component()['nameOf']('http://doid/1')).toBe('asthma disorder');
  });

  it('reads the names of a long list a few at a time', async () => {
    const waiting: (() => void)[] = [];
    search.mockImplementation(() => new Promise((resolve) => waiting.push(() => resolve(answer([], 'hash-1')))));
    await setup({ exclusions: Array.from({ length: 10 }, (_, i) => `http://doid/${i}`), release: 'hash-1' });
    expect(search).toHaveBeenCalledTimes(4);
    waiting.shift()!();
    await settle();
    expect(search).toHaveBeenCalledTimes(5);
  });
});
