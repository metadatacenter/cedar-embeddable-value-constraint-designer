import type { CevcdConfig } from '../cevcd-public-api';

/** What a reference shows of the published value constraint revision it names. */
export interface ReferenceIdentity {
  name: string;
  description: string;
  status: string | null;
}

/** Why a referenced revision's identity could not be read. */
export type ReferenceFailure = 'private' | 'unavailable';

/** A reference as the identity block reads it: a chosen reference, or a search result. */
export interface IdentifiedReference {
  id: string;
  version: string;
  name?: string | null;
  description?: string | null;
  status?: string | null;
}

type Loader = NonNullable<CevcdConfig['loadValueConstraint']>;

const key = (id: string, version: string) => `${id}@${version}`;

/*
 * A published revision never changes, so its identity is held for the life of the page under its
 * identifier and version. A failed read depends on the host's access, so it is held per loader:
 * a host that signs in and supplies a new loader reads the revision again.
 */
const identities = new Map<string, ReferenceIdentity>();
const failures = new WeakMap<Loader, Map<string, ReferenceFailure>>();

export function cachedReferenceIdentity(reference: IdentifiedReference): ReferenceIdentity | undefined {
  return identities.get(key(reference.id, reference.version));
}

export function cachedReferenceFailure(
  loader: Loader | null,
  reference: IdentifiedReference,
): ReferenceFailure | undefined {
  return loader ? failures.get(loader)?.get(key(reference.id, reference.version)) : undefined;
}

export function rememberReferenceIdentity(reference: IdentifiedReference, identity: ReferenceIdentity): void {
  identities.set(key(reference.id, reference.version), identity);
}

export function rememberReferenceFailure(
  loader: Loader,
  reference: IdentifiedReference,
  failure: ReferenceFailure,
): void {
  let byLoader = failures.get(loader);
  if (!byLoader) {
    byLoader = new Map();
    failures.set(loader, byLoader);
  }
  byLoader.set(key(reference.id, reference.version), failure);
}

/** Forget every identity read so far. Tests start from an empty cache. */
export function clearReferenceIdentities(): void {
  identities.clear();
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
