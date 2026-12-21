import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { PropertyDetailComponent } from './property-detail';
import type { PropertyHierarchy, PropertyHit } from './search-types';
import { PROPERTY_CHILD_PAGE, TerminologyClient } from './terminology-client';
import { MessageError, provideLocalization } from '../i18n/localization';

const part: PropertyHit = {
  type: 'property',
  sourceSystem: 'bioportal',
  sourceAcronym: 'RO',
  versionId: 'current',
  termIri: 'urn:part',
  termLabel: 'part of',
  propertyKind: 'object',
  obsolete: false,
  hasChildren: false,
};

const hierarchy: PropertyHierarchy = {
  selected: {
    sourceAcronym: 'RO',
    versionId: 'current',
    property: { iri: 'urn:part', kind: 'object', label: 'part of', obsolete: false, parents: [], literals: [] },
  },
  ancestors: [],
  children: [],
  offset: 0,
};

/** A promise the test settles when it chooses, to put an answer after something that raced it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** A panel about `hit`, reading from `client`, with what it reported recorded. */
async function panel(client: Partial<Record<keyof TerminologyClient, unknown>>, hit: PropertyHit = part) {
  TestBed.configureTestingModule({
    providers: [{ provide: TerminologyClient, useValue: client }, ...provideLocalization()],
  });
  const fixture = TestBed.createComponent(PropertyDetailComponent);
  const focused = vi.fn();
  const releases = vi.fn();
  fixture.componentInstance.focused.subscribe(focused);
  fixture.componentInstance.releases.subscribe(releases);
  fixture.componentRef.setInput('hit', hit);
  await fixture.whenStable();
  const shown = () => fixture.nativeElement as HTMLElement;
  return { fixture, focused, releases, shown };
}

describe('the property panel', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('stops reading when it closes, and reports nothing that arrives afterwards', async () => {
    const tree = deferred<PropertyHierarchy>();
    const versions = deferred<unknown[]>();
    const client = {
      propertyHierarchy: vi.fn().mockReturnValue(tree.promise),
      propertyVersions: vi.fn().mockReturnValue(versions.promise),
    };
    const { fixture, focused, releases } = await panel(client);
    const [treeSignal] = client.propertyHierarchy.mock.calls.map((call) => call[1] as AbortSignal);
    const [versionSignal] = client.propertyVersions.mock.calls.map((call) => call[1] as AbortSignal);
    fixture.destroy();
    expect(treeSignal?.aborted).toBe(true);
    expect(versionSignal?.aborted).toBe(true);
    tree.resolve(hierarchy);
    versions.resolve([{ id: 'current', propertiesAvailable: true }]);
    await Promise.resolve();
    await Promise.resolve();
    expect(focused.mock.calls).toEqual([[null]]);
    expect(releases).not.toHaveBeenCalled();
  });

  it('shows the answer to the property it is about now, not a failure of the one it was about', async () => {
    const first = deferred<PropertyHierarchy>();
    const has = { ...part, termIri: 'urn:has', termLabel: 'has part' };
    const client = {
      propertyHierarchy: vi
        .fn()
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce({
          ...hierarchy,
          selected: {
            ...hierarchy.selected,
            property: { ...hierarchy.selected.property, iri: 'urn:has', label: 'has part' },
          },
        }),
      propertyVersions: vi.fn().mockResolvedValue([]),
    };
    const { fixture, shown } = await panel(client);
    fixture.componentRef.setInput('hit', has);
    await fixture.whenStable();
    first.reject(new MessageError('The first property could not be read.'));
    await fixture.whenStable();
    expect(shown().querySelector('[role="alert"]')).toBeNull();
    expect(shown().querySelector('.node.self')?.textContent).toContain('has part');
  });

  it('says why more children could not be read, keeps those it has, and offers no Select meanwhile', async () => {
    const children = Array.from({ length: PROPERTY_CHILD_PAGE }, (_, i) => ({
      iri: `urn:child${i}`,
      kind: 'object' as const,
      label: `child ${i}`,
      obsolete: false,
      hasChildren: false,
    }));
    const client = {
      propertyHierarchy: vi
        .fn()
        .mockResolvedValueOnce({ ...hierarchy, children })
        .mockRejectedValueOnce(new MessageError('The server is busy.')),
      propertyVersions: vi.fn().mockResolvedValue([]),
    };
    const { fixture, shown } = await panel(client);
    shown().querySelector<HTMLButtonElement>('.more button')?.click();
    await fixture.whenStable();
    expect(client.propertyHierarchy).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.anything(),
      PROPERTY_CHILD_PAGE,
    );
    expect(shown().querySelector('[role="alert"]')?.textContent).toContain('The server is busy.');
    expect(shown().querySelectorAll('.node.self ~ .node')).toHaveLength(PROPERTY_CHILD_PAGE);
    expect(shown().querySelector<HTMLButtonElement>('button.use')?.disabled).toBe(true);
    expect(shown().querySelector('[role="status"]')).toBeNull();
  });

  it('reports the releases it read, with their labels, and only those that hold properties', async () => {
    const client = {
      propertyHierarchy: vi.fn().mockResolvedValue(hierarchy),
      propertyVersions: vi.fn().mockResolvedValue([
        { id: 'current', effectiveDate: '2026-11-01', declaredVersion: '2026-11', propertiesAvailable: true },
        { id: 'older', effectiveDate: '2025-01-01', propertiesAvailable: false },
      ]),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: TerminologyClient, useValue: client }, ...provideLocalization()],
    });
    const fixture = TestBed.createComponent(PropertyDetailComponent);
    const releases = vi.fn();
    fixture.componentInstance.releases.subscribe(releases);
    fixture.componentRef.setInput('hit', part);
    await fixture.whenStable();
    expect(releases).toHaveBeenCalledOnce();
    expect(releases).toHaveBeenCalledWith([
      { id: 'current', effectiveDate: '2026-11-01', declaredVersion: '2026-11', propertiesAvailable: true },
    ]);
  });

  it('reads no releases where the host pins them, and reports none', async () => {
    const client = {
      propertyHierarchy: vi.fn().mockResolvedValue(hierarchy),
      propertyVersions: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: TerminologyClient, useValue: client }, ...provideLocalization()],
    });
    const fixture = TestBed.createComponent(PropertyDetailComponent);
    const releases = vi.fn();
    fixture.componentInstance.releases.subscribe(releases);
    fixture.componentRef.setInput('hit', part);
    fixture.componentRef.setInput('allowVersions', false);
    await fixture.whenStable();
    expect(client.propertyVersions).not.toHaveBeenCalled();
    expect(releases).not.toHaveBeenCalled();
  });

  it('deduplicates repeated child IRIs when appending another page', async () => {
    const first = Array.from({ length: PROPERTY_CHILD_PAGE }, (_, i) => ({
      iri: `urn:child${i}`,
      kind: 'object' as const,
      label: `child ${i}`,
      obsolete: false,
      hasChildren: false,
    }));
    const overlap = [
      first[0]!,
      { iri: 'urn:child-new', kind: 'object' as const, label: 'new child', obsolete: false, hasChildren: false },
    ];
    const client = {
      propertyHierarchy: vi
        .fn()
        .mockResolvedValueOnce({ ...hierarchy, children: first })
        .mockResolvedValueOnce({ ...hierarchy, children: overlap }),
      propertyVersions: vi.fn().mockResolvedValue([]),
    };
    const { fixture, shown } = await panel(client);
    shown().querySelector<HTMLButtonElement>('.more button')?.click();
    await fixture.whenStable();
    expect(shown().querySelectorAll('.node.self ~ .node')).toHaveLength(PROPERTY_CHILD_PAGE + 1);
  });

  it('closes the release list on Escape without cancelling the picker', async () => {
    const client = {
      propertyHierarchy: vi.fn().mockResolvedValue(hierarchy),
      propertyVersions: vi.fn().mockResolvedValue([
        { id: 'current', effectiveDate: '2026-11-01', declaredVersion: '2026-11', propertiesAvailable: true },
        { id: 'older', effectiveDate: '2025-01-01', declaredVersion: '2025-01', propertiesAvailable: true },
      ]),
    };
    const { fixture, shown } = await panel(client);
    shown().querySelector<HTMLButtonElement>('.release-toggle')?.click();
    fixture.detectChanges();
    const list = shown().querySelector<HTMLElement>('.releases');
    expect(list).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    list!.dispatchEvent(escape);
    fixture.detectChanges();
    expect(escape.defaultPrevented).toBe(true);
    expect(shown().querySelector('.releases')).toBeNull();
  });

  it('stops offering more children when a full page adds no unseen IRIs and closes releases on navigate', async () => {
    const repeated = Array.from({ length: PROPERTY_CHILD_PAGE }, (_, i) => ({
      iri: `urn:child${i}`,
      kind: 'object' as const,
      label: `child ${i}`,
      obsolete: false,
      hasChildren: false,
    }));
    const client = {
      propertyHierarchy: vi
        .fn()
        .mockResolvedValueOnce({ ...hierarchy, children: repeated })
        .mockResolvedValueOnce({ ...hierarchy, children: repeated })
        .mockResolvedValueOnce({
          ...hierarchy,
          selected: {
            ...hierarchy.selected,
            property: { ...hierarchy.selected.property, iri: 'urn:child0', label: 'child 0' },
          },
          children: [],
        }),
      propertyVersions: vi.fn().mockResolvedValue([
        { id: 'current', effectiveDate: '2026-11-01', declaredVersion: '2026-11', propertiesAvailable: true },
        { id: 'older', effectiveDate: '2025-01-01', declaredVersion: '2025-01', propertiesAvailable: true },
      ]),
    };
    const { fixture, shown } = await panel(client);
    expect(shown().querySelector('.more button')).not.toBeNull();
    shown().querySelector<HTMLButtonElement>('.more button')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(shown().querySelector('.more button')).toBeNull();

    shown().querySelector<HTMLButtonElement>('.release-toggle')!.click();
    fixture.detectChanges();
    expect(shown().querySelector('.releases')).not.toBeNull();
    shown().querySelector<HTMLButtonElement>('.node.self ~ .node button.term')!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(shown().querySelector('.releases')).toBeNull();
  });
});
