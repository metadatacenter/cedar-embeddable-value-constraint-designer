/**
 * How the picker tells one source from another.
 *
 * A source is addressed by its system and its acronym together: an acronym means nothing outside
 * the system that assigned it, and AgroPortal holds ontologies under acronyms BioPortal also uses.
 * Keyed by the acronym alone, two such sources overwrote each other wherever the picker held one
 * per acronym.
 */

/** The system a source belongs to when none is named, as the versioned constraint shape says. */
export const DEFAULT_SOURCE_SYSTEM = 'bioportal';

/** A source as anything that names one does: a hit, a source block, a constraint's selector. */
export interface SourceRef {
  readonly sourceSystem?: string | undefined;
  readonly sourceAcronym: string;
}

/**
 * A source system as comparisons read it.
 *
 * An absent or blank system is BioPortal, and the name is compared without regard to case: the
 * specification writes `BioPortal`, the server answers `bioportal`, and the terminology server's
 * own router compares the two as one.
 */
export function systemOf(system: string | null | undefined): string {
  const named = typeof system === 'string' ? system.trim() : '';
  return (named === '' ? DEFAULT_SOURCE_SYSTEM : named).toLowerCase();
}

/** Capitalize the repository name for display only. Preserve other providers' labels. */
export function providerLabel(name: string): string {
  return name.trim().toLowerCase() === DEFAULT_SOURCE_SYSTEM ? 'BioPortal' : name;
}

/** The distribution key survives publication and model round trips even without a release. */
export function isUnversioned(system?: string | null): boolean {
  return systemOf(system) === 'bioportal-current';
}

export function sourceSystemLabel(system?: string | null): string {
  if (isUnversioned(system)) return 'BioPortal';
  return providerLabel(system?.trim() || DEFAULT_SOURCE_SYSTEM);
}

/** Whether two spellings name the same source system. */
export function sameSystem(a: string | null | undefined, b: string | null | undefined): boolean {
  return systemOf(a) === systemOf(b);
}

/** The pair that addresses a source, as one key. */
export function sourceKey(source: SourceRef): string {
  return JSON.stringify([systemOf(source.sourceSystem), source.sourceAcronym]);
}

/**
 * A source as a request names it: the system only where it is not the default, which is how a
 * request named every source before systems other than BioPortal could be named.
 */
export function selectorOf(source: SourceRef): { readonly sourceSystem?: string; readonly sourceAcronym: string } {
  const system = systemOf(source.sourceSystem);
  return system === DEFAULT_SOURCE_SYSTEM
    ? { sourceAcronym: source.sourceAcronym }
    : { sourceSystem: system, sourceAcronym: source.sourceAcronym };
}
