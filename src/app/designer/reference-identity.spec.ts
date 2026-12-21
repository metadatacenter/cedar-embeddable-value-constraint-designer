import { beforeEach, describe, expect, it } from 'vitest';
import type { CevcdValueConstraintSummary } from '../cevcd-public-api';
import {
  cachedReferenceOutcome,
  clearReferenceIdentities,
  failureOf,
  identityFromSummary,
  needsIdentity,
  readReferenceOutcome,
  referenceCacheKey,
  type ReferenceLoader,
} from './reference-identity';

// Every identifier, name and description here is synthetic.
const ALPHA = 'https://repo.example.org/value-constraints/00000000-0000-4000-8000-00000000000a';
const BETA = 'https://repo.example.org/value-constraints/00000000-0000-4000-8000-00000000000b';

type Answer = CevcdValueConstraintSummary | null;

const summary = (name: string, description = `${name} description`): CevcdValueConstraintSummary => ({
  id: ALPHA,
  version: '1.0.0',
  name,
  description,
  status: 'bibo:published',
  datatype: 'iri',
});

const identity = (name: string, description = `${name} description`) => ({
  name,
  description,
  status: 'bibo:published',
});

/** A loader that records what it is asked for and answers each request when the test says so. */
const deferredLoader = () => {
  const calls: string[] = [];
  const waiting: Array<{ resolve: (answer: Answer) => void; reject: (error: unknown) => void }> = [];
  const loader: ReferenceLoader = (id, version) => {
    calls.push(`${id} ${version}`);
    return new Promise<Answer>((resolve, reject) => waiting.push({ resolve, reject }));
  };
  return { loader, calls, waiting };
};

/** A loader that records what it is asked for and answers at once. */
const answeringLoader = (answer: () => Promise<Answer>) => {
  const calls: string[] = [];
  const loader: ReferenceLoader = (id, version) => {
    calls.push(`${id} ${version}`);
    return answer();
  };
  return { loader, calls };
};

/** Lets the loader be called: the helper calls it on a microtask, never inside the read. */
const called = () => Promise.resolve();

describe('reference identity', () => {
  beforeEach(() => clearReferenceIdentities());

  const alpha = { id: ALPHA, version: '1.0.0' };

  describe('answers held per loader', () => {
    it('holds nothing with no loader, and nothing for a loader that has not answered', async () => {
      const { loader, waiting } = deferredLoader();
      expect(cachedReferenceOutcome(null, alpha)).toBeUndefined();
      expect(cachedReferenceOutcome(loader, alpha)).toBeUndefined();

      const read = readReferenceOutcome(loader, alpha);
      await called();
      expect(cachedReferenceOutcome(loader, alpha)).toBeUndefined();

      waiting[0]!.resolve(summary('Synthetic label'));
      await expect(read).resolves.toEqual(identity('Synthetic label'));
      expect(cachedReferenceOutcome(loader, alpha)).toEqual(identity('Synthetic label'));
      // An answer is never held where a designer with no loader would find it.
      expect(cachedReferenceOutcome(null, alpha)).toBeUndefined();
    });

    it('asks the loader for the exact identifier and version, once however often it is read', async () => {
      const { loader, calls } = answeringLoader(() => Promise.resolve(summary('Synthetic label')));
      await expect(readReferenceOutcome(loader, alpha)).resolves.toEqual(identity('Synthetic label'));
      await expect(readReferenceOutcome(loader, alpha)).resolves.toEqual(identity('Synthetic label'));
      await expect(readReferenceOutcome(loader, { ...alpha, name: 'Ignored', status: null })).resolves.toEqual(
        identity('Synthetic label'),
      );
      expect(calls).toEqual([`${ALPHA} 1.0.0`]);
    });

    it('shares one request between readers that ask before the loader answers', async () => {
      const { loader, calls, waiting } = deferredLoader();
      const first = readReferenceOutcome(loader, alpha);
      const second = readReferenceOutcome(loader, alpha);
      await called();
      expect(calls).toEqual([`${ALPHA} 1.0.0`]);
      waiting[0]!.resolve(summary('Synthetic label'));
      await expect(Promise.all([first, second])).resolves.toEqual([
        identity('Synthetic label'),
        identity('Synthetic label'),
      ]);
      expect(calls).toHaveLength(1);
    });

    for (const [kind, answer, expected] of [
      ['success', () => Promise.resolve(summary('Synthetic label')), identity('Synthetic label')],
      ['forbidden', () => Promise.reject({ status: 403 }), 'private'],
      ['missing', () => Promise.resolve(null), 'unavailable'],
    ] as const) {
      it(`replaces the shared request with the settled result on ${kind}`, async () => {
        const { loader, calls } = answeringLoader(answer);
        const request = readReferenceOutcome(loader, alpha);
        expect(readReferenceOutcome(loader, alpha)).toBe(request);
        expect(cachedReferenceOutcome(loader, alpha)).toBeUndefined();
        const outcome = await request;
        expect(outcome).toEqual(expected);
        expect(cachedReferenceOutcome(loader, alpha)).toBe(outcome);
        const repeat = readReferenceOutcome(loader, alpha);
        expect(repeat).not.toBe(request);
        await expect(repeat).resolves.toBe(outcome);
        expect(calls).toHaveLength(1);
      });
    }

    it('does not answer for another loader, whether the first read succeeded or failed', async () => {
      const allowed = answeringLoader(() => Promise.resolve(summary('Synthetic label')));
      const refused = answeringLoader(() => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })));

      await readReferenceOutcome(allowed.loader, alpha);
      expect(cachedReferenceOutcome(refused.loader, alpha)).toBeUndefined();
      await expect(readReferenceOutcome(refused.loader, alpha)).resolves.toBe('private');

      expect(cachedReferenceOutcome(allowed.loader, alpha)).toEqual(identity('Synthetic label'));
      expect(cachedReferenceOutcome(refused.loader, alpha)).toBe('private');
      expect(allowed.calls).toHaveLength(1);
      expect(refused.calls).toHaveLength(1);

      // A loader supplied after a sign-in starts with no answers and reads the revision itself.
      const signedIn = answeringLoader(() => Promise.resolve(summary('Synthetic label after sign-in')));
      expect(cachedReferenceOutcome(signedIn.loader, alpha)).toBeUndefined();
      await expect(readReferenceOutcome(signedIn.loader, alpha)).resolves.toEqual(
        identity('Synthetic label after sign-in'),
      );
      expect(cachedReferenceOutcome(refused.loader, alpha)).toBe('private');
    });
  });

  describe('the exact revision', () => {
    it('keeps the requested revision when a host reuses its reference object before the loader runs', async () => {
      const { loader, calls } = answeringLoader(() => Promise.resolve(summary('Original')));
      const edited = { ...alpha };
      const request = readReferenceOutcome(loader, edited);
      edited.id = BETA;
      edited.version = '2.0.0';
      await expect(request).resolves.toEqual(identity('Original'));
      expect(calls).toEqual([`${ALPHA} 1.0.0`]);
      expect(cachedReferenceOutcome(loader, alpha)).toEqual(identity('Original'));
      expect(cachedReferenceOutcome(loader, edited)).toBeUndefined();
    });

    it('holds an answer under the identifier and version asked for, and under no other revision', async () => {
      const { loader, calls } = answeringLoader(() => Promise.resolve(summary('Synthetic label')));
      await readReferenceOutcome(loader, alpha);

      expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0.1' })).toBeUndefined();
      expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0' })).toBeUndefined();
      expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '' })).toBeUndefined();
      expect(cachedReferenceOutcome(loader, { id: BETA, version: '1.0.0' })).toBeUndefined();
      expect(cachedReferenceOutcome(loader, { id: `${ALPHA}/`, version: '1.0.0' })).toBeUndefined();

      // The loader returned 1.0.0 for the 1.0.1 request. Never label the other revision with it.
      await expect(readReferenceOutcome(loader, { id: ALPHA, version: '1.0.1' })).resolves.toBe('unavailable');
      expect(calls).toEqual([`${ALPHA} 1.0.0`, `${ALPHA} 1.0.1`]);
      expect(cachedReferenceOutcome(loader, alpha)).toEqual(identity('Synthetic label'));
    });

    it('refuses another identifier at the requested version', async () => {
      const { loader } = answeringLoader(() => Promise.resolve(summary('Other identifier')));
      await expect(readReferenceOutcome(loader, { id: BETA, version: '1.0.0' })).resolves.toBe('unavailable');
    });

    it('holds a failure under the exact revision too', async () => {
      const { loader } = answeringLoader(() => Promise.resolve(null));
      await expect(readReferenceOutcome(loader, alpha)).resolves.toBe('unavailable');
      expect(cachedReferenceOutcome(loader, alpha)).toBe('unavailable');
      expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '2.0.0' })).toBeUndefined();
      expect(cachedReferenceOutcome(loader, { id: BETA, version: '1.0.0' })).toBeUndefined();
    });

    it('keys two revisions apart even when their identifier and version spell the same text together', () => {
      expect(referenceCacheKey({ id: 'a@b', version: 'c' })).not.toBe(referenceCacheKey({ id: 'a', version: 'b@c' }));
      expect(referenceCacheKey({ id: 'a","b', version: 'c' })).not.toBe(
        referenceCacheKey({ id: 'a', version: 'b","c' }),
      );
      expect(referenceCacheKey({ id: ALPHA, version: '1.0.0' })).toBe(
        referenceCacheKey({ id: ALPHA, version: '1.0.0', name: 'Ignored' } as { id: string; version: string }),
      );
    });
  });

  describe('failures', () => {
    it.each([
      ['a 401 rejection', () => Promise.reject(Object.assign(new Error('Unauthorized'), { status: 401 })), 'private'],
      ['a 403 rejection', () => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })), 'private'],
      ['a 404 rejection', () => Promise.reject(Object.assign(new Error('Not found'), { status: 404 })), 'unavailable'],
      ['a rejection with no status', () => Promise.reject(new Error('offline')), 'unavailable'],
      ['a rejection with no reason', () => Promise.reject(undefined), 'unavailable'],
      ['no such revision', () => Promise.resolve(null), 'unavailable'],
      ['an answer that is no summary', () => Promise.resolve('Synthetic label' as unknown as Answer), 'unavailable'],
    ] as const)('reads %s as %s, and holds it for that loader', async (_case, answer, outcome) => {
      const { loader, calls } = answeringLoader(answer);
      await expect(readReferenceOutcome(loader, alpha)).resolves.toBe(outcome);
      await expect(readReferenceOutcome(loader, alpha)).resolves.toBe(outcome);
      expect(cachedReferenceOutcome(loader, alpha)).toBe(outcome);
      expect(calls).toHaveLength(1);
    });

    it('settles unreadable host responses so concurrent and later readers get the fallback', async () => {
      for (const answer of [
        async () => ({
          ...summary('Hidden'),
          get id(): string {
            throw new Error('Unreadable id');
          },
        }),
        async () => ({
          ...summary('Hidden'),
          get name(): string {
            throw new Error('Unreadable name');
          },
        }),
        async () =>
          Promise.reject({
            get status(): number {
              throw new Error('Unreadable status');
            },
          }),
      ]) {
        const { loader, calls } = answeringLoader(answer);
        const pending = readReferenceOutcome(loader, alpha);
        expect(readReferenceOutcome(loader, alpha)).toBe(pending);
        await expect(pending).resolves.toBe('unavailable');
        expect(cachedReferenceOutcome(loader, alpha)).toBe('unavailable');
        await expect(readReferenceOutcome(loader, alpha)).resolves.toBe('unavailable');
        expect(calls).toHaveLength(1);
      }
    });

    it('reads a loader that throws as a failure rather than throwing at the reader', async () => {
      const throwing: ReferenceLoader = () => {
        throw Object.assign(new Error('Forbidden'), { status: 403 });
      };
      const broken: ReferenceLoader = () => {
        throw new TypeError('not a function');
      };
      await expect(readReferenceOutcome(throwing, alpha)).resolves.toBe('private');
      await expect(readReferenceOutcome(broken, alpha)).resolves.toBe('unavailable');
    });

    it('lets one revision fail without failing another', async () => {
      const { loader, waiting } = deferredLoader();
      const first = readReferenceOutcome(loader, alpha);
      const second = readReferenceOutcome(loader, { id: BETA, version: '2.0.0' });
      await called();
      waiting[0]!.reject(Object.assign(new Error('Forbidden'), { status: 403 }));
      waiting[1]!.resolve({ ...summary('Synthetic second label'), id: BETA, version: '2.0.0' });
      await expect(first).resolves.toBe('private');
      await expect(second).resolves.toEqual(identity('Synthetic second label'));
    });
  });

  describe('late answers', () => {
    it("keeps an earlier loader's late answer out of the answers of the loader that replaced it", async () => {
      const earlier = deferredLoader();
      const later = answeringLoader(() => Promise.reject(Object.assign(new Error('Forbidden'), { status: 403 })));

      const stale = readReferenceOutcome(earlier.loader, alpha);
      await called();
      await expect(readReferenceOutcome(later.loader, alpha)).resolves.toBe('private');

      earlier.waiting[0]!.resolve(summary('Synthetic stale label'));
      await expect(stale).resolves.toEqual(identity('Synthetic stale label'));

      expect(cachedReferenceOutcome(later.loader, alpha)).toBe('private');
      expect(cachedReferenceOutcome(null, alpha)).toBeUndefined();
      // The answer still belongs to the loader that gave it, should the host supply that loader again.
      expect(cachedReferenceOutcome(earlier.loader, alpha)).toEqual(identity('Synthetic stale label'));
      expect(later.calls).toHaveLength(1);
    });

    it('keeps an answer that arrives after the answers were cleared out of the new ones', async () => {
      const { loader, calls, waiting } = deferredLoader();
      const stale = readReferenceOutcome(loader, alpha);
      await called();

      clearReferenceIdentities();
      waiting[0]!.resolve(summary('Synthetic stale label'));
      await expect(stale).resolves.toEqual(identity('Synthetic stale label'));
      expect(cachedReferenceOutcome(loader, alpha)).toBeUndefined();

      // The loader is asked again, and only its new answer is held.
      const fresh = readReferenceOutcome(loader, alpha);
      await called();
      expect(calls).toHaveLength(2);
      expect(cachedReferenceOutcome(loader, alpha)).toBeUndefined();
      waiting[1]!.resolve(summary('Synthetic fresh label'));
      await expect(fresh).resolves.toEqual(identity('Synthetic fresh label'));
      expect(cachedReferenceOutcome(loader, alpha)).toEqual(identity('Synthetic fresh label'));
    });

    it('forgets every loader when cleared', async () => {
      const first = answeringLoader(() => Promise.resolve(summary('Synthetic label')));
      const second = answeringLoader(() => Promise.resolve(null));
      await readReferenceOutcome(first.loader, alpha);
      await readReferenceOutcome(second.loader, alpha);

      clearReferenceIdentities();
      expect(cachedReferenceOutcome(first.loader, alpha)).toBeUndefined();
      expect(cachedReferenceOutcome(second.loader, alpha)).toBeUndefined();
      await readReferenceOutcome(first.loader, alpha);
      expect(first.calls).toHaveLength(2);
    });
  });

  describe('failureOf', () => {
    it.each([
      [{ status: 401 }, 'private'],
      [{ status: 403 }, 'private'],
      [Object.assign(new Error('Forbidden'), { status: 403 }), 'private'],
      [{ status: 400 }, 'unavailable'],
      [{ status: 404 }, 'unavailable'],
      [{ status: 500 }, 'unavailable'],
      [{ status: '403' }, 'unavailable'],
      [{ statusCode: 403 }, 'unavailable'],
      [new Error('offline'), 'unavailable'],
      [{}, 'unavailable'],
      [403, 'unavailable'],
      ['403', 'unavailable'],
      [null, 'unavailable'],
      [undefined, 'unavailable'],
    ] as const)('reads %j as %s', (error, failure) => {
      expect(failureOf(error)).toBe(failure);
    });
  });

  describe('identityFromSummary', () => {
    it('reads the name, description and status an answer states, trimmed', () => {
      expect(
        identityFromSummary({
          id: ALPHA,
          version: '1.0.0',
          name: '  Synthetic label ',
          description: '\tSynthetic description\n',
          status: ' bibo:published ',
        }),
      ).toEqual({ name: 'Synthetic label', description: 'Synthetic description', status: 'bibo:published' });
    });

    it('reads what an answer leaves out, or states as something other than text, as empty', () => {
      expect(identityFromSummary({})).toEqual({ name: '', description: '', status: null });
      expect(identityFromSummary({ name: 7, description: null, status: '   ' })).toEqual({
        name: '',
        description: '',
        status: null,
      });
      expect(identityFromSummary({ name: 'Synthetic label', description: ['x'], status: false })).toEqual({
        name: 'Synthetic label',
        description: '',
        status: null,
      });
    });

    it.each([[null], [undefined], [''], ['Synthetic label'], [0], [1], [false], [true]])(
      'finds no revision in %j',
      (answer) => {
        expect(identityFromSummary(answer)).toBeNull();
      },
    );
  });

  describe('needsIdentity', () => {
    it.each([
      [{ id: ALPHA, version: '1.0.0' }, true],
      [{ id: ALPHA, version: '1.0.0', name: 'Synthetic label' }, true],
      [{ id: ALPHA, version: '1.0.0', name: 'Synthetic label', status: null }, true],
      [{ id: ALPHA, version: '1.0.0', name: 'Synthetic label', status: '' }, true],
      [{ id: ALPHA, version: '1.0.0', status: 'bibo:published' }, true],
      [{ id: ALPHA, version: '1.0.0', name: null, status: 'bibo:published' }, true],
      [{ id: ALPHA, version: '1.0.0', name: '   ', status: 'bibo:published' }, true],
      [{ id: ALPHA, version: '1.0.0', name: 'Synthetic label', status: 'bibo:published' }, false],
      [{ id: ALPHA, version: '1.0.0', name: 'Synthetic label', status: 'bibo:published', description: null }, false],
    ] as const)('says whether %j must be read from the host: %s', (reference, needed) => {
      expect(needsIdentity(reference)).toBe(needed);
    });
  });

  it('bounds the per-loader cache by evicting the oldest entries past 1024', async () => {
    const loader: ReferenceLoader = async (id, version) => ({
      id,
      version: version ?? '1.0.0',
      name: `Name ${version}`,
      description: '',
      status: 'bibo:published',
      datatype: 'iri',
    });
    for (let i = 0; i < 1030; i++) {
      await readReferenceOutcome(loader, { id: ALPHA, version: `1.0.${i}` });
    }
    expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0.0' })).toBeUndefined();
    expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0.5' })).toBeUndefined();
    expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0.6' })).toMatchObject({ name: 'Name 1.0.6' });
    expect(cachedReferenceOutcome(loader, { id: ALPHA, version: '1.0.1029' })).toMatchObject({
      name: 'Name 1.0.1029',
    });
  });
});
