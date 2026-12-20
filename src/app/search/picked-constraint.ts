import type { ConstraintLinks } from 'cedar-model-typescript-library';
import { TextPolicy, readConstraintLinks } from 'cedar-model-typescript-library/policy';
/**
 * Structural view of a picked search hit and its conversion to the published `ControlledTermConfig`
 * shape. The mapper narrows on `type` and reads only the fields each hit kind carries.
 */

/**
 * The snapshot an author pinned, where they pinned one.
 *
 * `id` is the snapshot's content hash and the only part resolution reads; the
 * other two are labels for people. The picker also reports whether a later
 * extraction of the same source bytes exists, which is a thing to say while
 * choosing rather than a thing to store — a pin written before one was superseded
 * still resolves, because a published template has to keep meaning what it meant.
 */
export interface PickedVersion {
  readonly id?: string;
  readonly effectiveDate?: string;
  readonly declaredVersion?: string;
  readonly superseded?: boolean;
}

interface HitBase {
  readonly links?: ConstraintLinks;
  readonly type: string;
  readonly sourceAcronym: string;
  readonly sourceSystem?: string | undefined;
  readonly sourceIri?: string | undefined;
  readonly sourceName?: string | undefined;
  readonly version?: PickedVersion | undefined;
}

export interface PickedClass extends HitBase {
  readonly type: 'class';
  readonly termType?: string;
  readonly termIri: string;
  readonly termLabel: string;
}

export interface PickedBranch extends HitBase {
  readonly type: 'branch';
  readonly termBaseIri: string;
  readonly termBaseLabel: string;
}

export interface PickedOntology extends HitBase {
  readonly type: 'ontology';
  readonly termCount?: number | undefined;
}

export interface PickedValueSet extends HitBase {
  readonly type: 'valueSet';
  readonly termBaseIri: string;
  readonly termBaseLabel?: string;
  readonly termCount?: number | undefined;
}

/**
 * What a value set is called: its label, or the IRI that identifies it where it has none.
 *
 * The label is optional in the contract, and the server offers value sets whose label the store does
 * not hold. A row, a selection or a constraint without a name gave an author nothing to go by.
 */
export function valueSetName(set: { readonly termBaseIri: string; readonly termBaseLabel?: string }): string {
  return set.termBaseLabel !== undefined && !TextPolicy.isBlank(set.termBaseLabel)
    ? set.termBaseLabel
    : set.termBaseIri;
}

export interface PickedProperty extends HitBase {
  readonly type: 'property';
  readonly termIri: string;
  readonly termLabel: string;
  readonly propertyKind: 'object' | 'datatype' | 'annotation';
}
export type PickedConstraint = PickedClass | PickedBranch | PickedOntology | PickedValueSet | PickedProperty;

import { ControlledTermConfig } from './constraint-set';

/**
 * Converts a picked hit of any of the five searchable kinds (class, branch, ontology, valueSet,
 * property) into the `ControlledTermConfig` shape the constraint table and host contract store.
 */
export function toControlledTermConfig(picked: PickedConstraint): ControlledTermConfig {
  /*
   * A version with no `id` names nothing: the hash is what resolution reads, and
   * the other two members are labels. Absent, the constraint resolves against the
   * latest snapshot the terminology server serves — a different statement from
   * naming one, and not a default to invent.
   */
  const version =
    picked.version?.id === undefined
      ? undefined
      : {
          id: picked.version.id,
          ...(picked.version.effectiveDate === undefined ? {} : { effectiveDate: picked.version.effectiveDate }),
          ...(picked.version.declaredVersion === undefined ? {} : { declaredVersion: picked.version.declaredVersion }),
        };
  /*
   * What every kind of constraint records about its source. A member the pick has no value for is
   * left out rather than set to undefined: the two read the same to JSON, but not to `in`, to
   * `Object.keys`, or to a host compiled with `exactOptionalPropertyTypes`.
   */
  const links = readConstraintLinks(picked.links) ?? undefined;
  const sourceIri =
    picked.sourceIri !== undefined && !TextPolicy.isBlank(picked.sourceIri) ? picked.sourceIri : undefined;
  const recorded = {
    ...(picked.sourceSystem === undefined ? {} : { sourceSystem: picked.sourceSystem }),
    ...(links === undefined ? {} : { links }),
    ...(sourceIri === undefined ? {} : { iri: sourceIri }),
    ...(version === undefined ? {} : { version }),
  };

  /*
   * A name, always. The picker's `sourceName` is optional — a source block can
   * arrive with an acronym and nothing else — and the model library refuses an
   * ontology constraint without one, so building a template from such a pick
   * threw. The acronym is what an author recognises anyway.
   */
  const sourceName = picked.sourceName || picked.sourceAcronym;

  switch (picked.type) {
    case 'property':
      return {
        sourceType: 'ontology-property',
        sourceId: picked.termIri,
        sourceName: picked.termLabel,
        ontologyId: picked.sourceAcronym,
        ontologyName: sourceName,
        propertyKind: picked.propertyKind,
        ...recorded,
      };
    case 'class':
      return {
        sourceType: 'ontology-term',
        termType: picked.termType === 'value' ? 'Value' : 'OntologyClass',
        sourceId: picked.termIri,
        sourceName: picked.termLabel,
        ontologyId: picked.sourceAcronym,
        ontologyName: sourceName,
        ...recorded,
      };
    case 'branch':
      return {
        sourceType: 'ontology-branch',
        sourceId: picked.sourceAcronym,
        ontologyName: sourceName,
        branchRootId: picked.termBaseIri,
        branchRootName: picked.termBaseLabel,
        // Every level below the root, as the legacy designer started a branch. Depth 1 offered only
        // the root's direct subtypes, and now that integrated search honours depth, an author who
        // picked DOID's "disease" would have been offered 8 terms of its 12,220.
        searchDepth: 0,
        ...recorded,
      };
    case 'ontology':
      /*
       * No `uri`. A lookup finds an ontology by its source system and acronym, and `iri` carries its
       * canonical identity where the source gives one. A stored constraint keeps the address it states.
       */
      return {
        sourceType: 'ontology',
        sourceId: picked.sourceAcronym,
        ontologyId: picked.sourceAcronym,
        ontologyName: sourceName,
        ...(picked.termCount === undefined ? {} : { numTerms: picked.termCount }),
        ...recorded,
      };
    case 'valueSet':
      return {
        sourceType: 'value-set',
        sourceId: picked.termBaseIri,
        // A name, always, for the same reason as the source's: the model library refuses a
        // value-set constraint with no name, so the designer could not add it.
        sourceName: valueSetName(picked),
        ontologyId: picked.sourceAcronym,
        ontologyName: sourceName,
        ...(picked.termCount === undefined ? {} : { numTerms: picked.termCount }),
        ...recorded,
      };
  }
}
