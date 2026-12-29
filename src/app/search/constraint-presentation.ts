import { DEFAULT_BRANCH_OPERATOR, type ControlledTermConfig } from './constraint-set';
import { DEFAULT_SOURCE_SYSTEM, sourceKey, systemOf } from './source-key';

/** The translation key of the word a constraint row uses for its kind. */
export function constraintKind(c: ControlledTermConfig): string {
  const kinds: Readonly<Record<string, string>> = {
    'ontology-term': 'table.kind.ontologyTerm',
    'ontology-branch': 'table.kind.ontologyBranch',
    ontology: 'table.kind.ontology',
    'value-set': 'table.kind.valueSet',
    'ontology-property': 'table.kind.ontologyProperty',
  };
  return Object.hasOwn(kinds, c.sourceType) ? (kinds[c.sourceType] ?? '') : '';
}

/*
 * Each of these returns an empty string for a row whose kind it does not recognize. The table shows
 * a host's set as it was given, refused rows included, and a row read as undefined failed wherever
 * its label or acronym was used as text.
 */

/**
 * What an author reads on a constraint row.
 *
 * Dispatches by `sourceType` rather than a flat fallback chain so adding a field to
 * one variant cannot silently shadow another.
 */
export function constraintLabel(c: ControlledTermConfig): string {
  switch (c.sourceType) {
    case 'ontology-branch':
      return c.branchRootName || c.branchRootId || c.sourceType;
    case 'ontology':
      return c.ontologyName || c.ontologyId || c.sourceType;
    case 'ontology-property':
    case 'ontology-term':
      return c.label || c.sourceName || c.sourceId || c.sourceType;
    case 'value-set':
      return c.sourceName || c.sourceId || c.sourceType;
    default:
      return '';
  }
}

/** The identifier the constraint names: an ontology, branch root, term, property, or value set. */
export function constraintUri(c: ControlledTermConfig): string {
  switch (c.sourceType) {
    case 'ontology-branch':
      return c.branchRootId;
    case 'ontology':
      // A stored constraint may state a service address. A new one states at most its canonical IRI.
      return c.uri || c.iri || c.ontologyId;
    case 'ontology-property':
    case 'ontology-term':
    case 'value-set':
      return c.sourceId;
    default:
      return '';
  }
}

/**
 * The acronym a source is served under, from however a constraint or an arrangement names it.
 *
 * The server names a term's source by the address of its ontology, which ends in the acronym. A
 * stored constraint may name its source the same way: 11 value sets in the 2026-11-16 production
 * snapshot name their collection by its address, and legacy class constraints may store a display
 * string such as `"Human Disease Ontology (DOID)"`.
 */
export function servedAcronym(source: string): string {
  if (typeof source !== 'string') return '';
  const trimmed = source.trim();
  if (trimmed.includes('/')) return trimmed.split('/').filter(Boolean).at(-1) ?? '';
  const labelled = /\(([^()\s/]+)\)\s*$/.exec(trimmed);
  return labelled?.[1] ?? trimmed;
}

/** The acronym of the ontology a constraint belongs to, where it belongs to one. */
export function constraintAcronym(c: ControlledTermConfig): string {
  switch (c.sourceType) {
    case 'ontology':
      return c.ontologyId;
    case 'ontology-branch':
      return c.sourceId || c.source || '';
    case 'ontology-property':
    case 'ontology-term':
      return c.ontologyId || c.source || '';
    case 'value-set':
      // A value set names the collection it belongs to and carries no `source`.
      return c.ontologyId || '';
    default:
      return '';
  }
}

/** The source of an answer that a list defines itself, such as a caDSR permissible value. */
export const LIST_SOURCE = 'LOCAL';

/** Where CEDAR mints the IRI of an answer a caDSR value domain defines. */
const CADSR_ANSWER_PATH = '/cadsr/value-domains/';

/**
 * Whether a list defines this answer itself. The answer then belongs to no vocabulary, so it has no
 * source system and no release. `ControlledTermVersionFreezer` in the artifact library reads the
 * same condition when it publishes a template.
 */
export function definedByTheList(c: ControlledTermConfig): boolean {
  return (
    c.sourceType === 'ontology-term' &&
    constraintAcronym(c) === LIST_SOURCE &&
    systemOf(c.sourceSystem) === DEFAULT_SOURCE_SYSTEM &&
    !c.iri &&
    !c.version?.id
  );
}

/** The registry that defines a list's answer, read from the answer's IRI, or null where the IRI names none. */
export function answerRegistry(termIri: string): string | null {
  return typeof termIri === 'string' && termIri.includes(CADSR_ANSWER_PATH) ? 'caDSR' : null;
}

/**
 * Identity of a term within its vocabulary and release, so an obsolescence observation from one
 * ontology or release does not warn about the same IRI in another.
 *
 * `releaseId` is empty (`''`) when no release identifier is pinned (meaning the current/latest
 * release on the active terminology server).
 */
export function scopedTermKey(
  sourceSystem: string | undefined,
  sourceAcronym: string,
  releaseId: string | undefined,
  termIri: string,
): string {
  return JSON.stringify([
    sourceKey({ sourceSystem, sourceAcronym: servedAcronym(sourceAcronym) }),
    releaseId ?? '',
    termIri,
  ]);
}

/** Semantic identity excludes labels and other display metadata. */
export function constraintIdentity(c: ControlledTermConfig): string {
  const acronym = servedAcronym(constraintAcronym(c));
  return JSON.stringify([
    c.sourceType,
    systemOf(c.sourceSystem),
    acronym,
    c.sourceType === 'ontology' ? acronym : constraintUri(c),
    c.version?.id ?? null,
    c.sourceType === 'ontology-branch' ? (c.searchDepth ?? 0) : null,
    // One root selected two ways is two constraints: with its root, and without it.
    c.sourceType === 'ontology-branch' ? (c.operator ?? DEFAULT_BRANCH_OPERATOR) : null,
    c.sourceType === 'ontology-term' ? (c.termType ?? 'OntologyClass') : null,
    // OWL lets one IRI name a property of two kinds, and the server keeps each kind apart.
    c.sourceType === 'ontology-property' ? c.propertyKind : null,
  ]);
}
