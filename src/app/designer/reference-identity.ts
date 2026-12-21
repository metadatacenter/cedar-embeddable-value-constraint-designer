import type { CevcdConfig } from '../cevcd-public-api';

/** What a reference shows of the published value constraint revision it names. */
export interface ReferenceIdentity {
  name: string;
  description: string;
  status: string | null;
}

/** Why a referenced revision's identity could not be read. */
export type ReferenceFailure = 'private' | 'unavailable';

/** What a host's loader said of a referenced revision: its identity, or why it could not be read. */
export type ReferenceOutcome = ReferenceIdentity | ReferenceFailure;

/** A reference as the identity block reads it: a chosen reference, or a search result. */
export interface IdentifiedReference {
  id: string;
  version: string;
  name?: string | null;
  description?: string | null;
  status?: string | null;
}

/** The host's `loadValueConstraint` callback. */
export type ReferenceLoader = NonNullable<CevcdConfig['loadValueConstraint']>;

interface LoaderAnswers {
  /** What the loader has said of each revision it was asked for. */
  readonly settled: Map<string, ReferenceOutcome>;
  /** The revisions the loader is being asked for, so that designers sharing it ask once. */
  readonly pending: Map<string, Promise<ReferenceOutcome>>;
}

/*
 * A loader answers with the access of the host that supplied it, so everything it says is held under
 * that loader: identities and failures alike, each under the exact identifier and version asked for.
 * Designers given the same loader share its answers for the life of the page. A host that signs in
 * or out supplies a new loader, which starts with no answers and reads each revision again.
 */
let answers = new WeakMap<ReferenceLoader, LoaderAnswers>();

/** The key of one revision. An identifier and a version never run together into another pair's key. */
export function referenceCacheKey(reference: { id: string; version: string }): string {
  return JSON.stringify([reference.id, reference.version]);
}

/** What the loader has already said of the revision. Undefined with no loader, or before it answers. */
export function cachedReferenceOutcome(
  loader: ReferenceLoader | null,
  reference: IdentifiedReference,
): ReferenceOutcome | undefined {
  return loader ? answers.get(loader)?.settled.get(referenceCacheKey(reference)) : undefined;
}

/**
 * Asks the loader for the revision, once however many designers ask, and resolves with what it
 * said. The answer is held under the loader that gave it and under no other, so one that arrives
 * after the host has replaced the loader, or after the answers were cleared, reaches neither the
 * new loader's answers nor the cleared ones.
 */
export function readReferenceOutcome(
  loader: ReferenceLoader,
  reference: IdentifiedReference,
): Promise<ReferenceOutcome> {
  let held = answers.get(loader);
  if (!held) {
    held = { settled: new Map(), pending: new Map() };
    answers.set(loader, held);
  }
  const { settled, pending } = held;
  const key = referenceCacheKey(reference);
  const known = settled.get(key);
  if (known !== undefined) return Promise.resolve(known);
  let request = pending.get(key);
  if (!request) {
    request = Promise.resolve()
      .then(() => loader(reference.id, reference.version))
      .then(
        (answer): ReferenceOutcome =>
          answer?.id === reference.id && answer.version === reference.version
            ? (identityFromSummary(answer) ?? 'unavailable')
            : 'unavailable',
        failureOf,
      )
      // Reading a property on a host response or rejection can itself throw.
      // Always settle the shared request so the pending map releases it.
      .catch((): ReferenceOutcome => 'unavailable')
      .then((outcome) => {
        pending.delete(key);
        settled.set(key, outcome);
        return outcome;
      });
    pending.set(key, request);
  }
  return request;
}

/** Forget everything every loader has said. Tests start from no answers. */
export function clearReferenceIdentities(): void {
  answers = new WeakMap();
}

/** Whether a reference states too little of itself to show without asking the host. */
export function needsIdentity(reference: IdentifiedReference): boolean {
  return !reference.name?.trim() || !reference.status;
}

/** Whether a host's load failure reports that the user may not read the value constraint. */
export function failureOf(error: unknown): ReferenceFailure {
  const status =
    error && typeof error === 'object' && 'status' in error ? (error as { status: unknown }).status : undefined;
  return status === 401 || status === 403 ? 'private' : 'unavailable';
}

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** The identity a host's answer states, or null when it found no such revision. */
export function identityFromSummary(answer: unknown): ReferenceIdentity | null {
  if (!answer || typeof answer !== 'object') return null;
  const summary = answer as Record<string, unknown>;
  return {
    name: text(summary['name']),
    description: text(summary['description']),
    status: text(summary['status']) || null,
  };
}
