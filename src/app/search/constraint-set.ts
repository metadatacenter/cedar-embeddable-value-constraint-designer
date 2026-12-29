import type { ConstraintLinks } from './constraint-links';
export interface ControlledTermVersionRef {
  id: string;
  effectiveDate?: string;
  declaredVersion?: string;
}

/**
 * A vocabulary constraint, discriminated across its five variants.
 *
 * Each variant declares only its own fields and requires the identifier it cannot exist
 * without. Property names are part of the published `constraintSet` host contract, where
 * `sourceId` carries different meanings by variant: the term's or property's IRI on a
 * term or property, the value set's IRI on a value set, and the *ontology's acronym* on
 * a branch.
 */
interface ControlledTermCommon {
  links?: ConstraintLinks;
  /** The source's own IRI, as distinct from the acronym an author recognises. */
  iri?: string;
  sourceSystem?: string;
  /**
   * The snapshot the author pinned, where they pinned one. Absent means the
   * latest the terminology server serves, resolved when the template is read.
   */
  version?: ControlledTermVersionRef;
}

/** Every term in one ontology. */
export interface OntologyConstraint extends ControlledTermCommon {
  sourceType: 'ontology';
  /** The ontology's acronym, which is its identity here. */
  ontologyId: string;
  ontologyName?: string;
  /**
   * The ontology's service address, which only a stored constraint may state. A constraint built
   * from a pick leaves it out, and one that states it keeps it unchanged.
   */
  uri?: string;
  /** The acronym again, as a search hit carries it. */
  sourceId?: string;
  numTerms?: number | null;
  exclusions?: string[];
}

/**
 * How a branch selects terms beneath its root. `is-a` admits the root and its descendants,
 * `descendant-of` admits the descendants without the root, and `descendant-leaf` admits only the
 * descendants that have no children of their own.
 */
export type BranchOperator = 'is-a' | 'descendant-of' | 'descendant-leaf';

/** Every branch operator, in the order an author is offered them. */
export const BRANCH_OPERATORS: readonly BranchOperator[] = ['is-a', 'descendant-of', 'descendant-leaf'];

/** The operator a branch selects with when it states none. */
export const DEFAULT_BRANCH_OPERATOR: BranchOperator = 'is-a';

export function isBranchOperator(value: unknown): value is BranchOperator {
  return typeof value === 'string' && (BRANCH_OPERATORS as readonly string[]).includes(value);
}

/** Every term under one root, to a chosen depth. */
export interface BranchConstraint extends ControlledTermCommon {
  sourceType: 'ontology-branch';
  /** The branch root's IRI. The branch is this term and its descendants. */
  branchRootId: string;
  branchRootName?: string;
  /** The acronym of the ontology the branch is drawn from — not the branch's own IRI. */
  sourceId?: string;
  source?: string;
  ontologyName?: string;
  searchDepth?: number;
  /** How the branch selects terms beneath its root. Absent means `is-a`. */
  operator?: BranchOperator;
}

/** One term, named exactly. */
export interface ClassConstraint extends ControlledTermCommon {
  sourceType: 'ontology-term';
  /** The term's IRI. */
  sourceId: string;
  /** The term's label, and the preferred label the source gives it. */
  label?: string;
  sourceName?: string;
  /** The ontology the term is drawn from. */
  ontologyId?: string;
  ontologyName?: string;
  source?: string;
  termType?: 'OntologyClass' | 'Value';
}

/** A curated list of values, which CEDAR treats as its own kind of source. */
export interface ValueSetConstraint extends ControlledTermCommon {
  sourceType: 'value-set';
  /** The value set's IRI. */
  sourceId: string;
  sourceName?: string;
  /** The collection the value set belongs to. */
  ontologyId?: string;
  ontologyName?: string;
  numTerms?: number | null;
  exclusions?: string[];
}

/** One property from a versioned ontology; not a class value constraint. */
export interface PropertyConstraint extends ControlledTermCommon {
  sourceType: 'ontology-property';
  sourceId: string;
  sourceName: string;
  ontologyId: string;
  ontologyName?: string;
  source?: string;
  label?: string;
  propertyKind: 'object' | 'datatype' | 'annotation';
}
export type ControlledTermConfig =
  OntologyConstraint | BranchConstraint | ClassConstraint | ValueSetConstraint | PropertyConstraint;

export interface ControlledTermAction {
  action: string;
  termUri: string;
  sourceUri: string;
  source: string;
  type: 'OntologyClass' | 'Value';
  to?: number;
}

/**
 * Composed coded rules on a field bound to a value constraint, in the model's wire shape
 * (`values` and optional `exclude`, each reference carrying its `resolved` snapshot).
 */
export interface ComposedCodedRules {
  readonly values: readonly Record<string, unknown>[];
  readonly exclude?: readonly Record<string, unknown>[];
}

export interface ControlledTermSet {
  constraints: ControlledTermConfig[];
  actions: ControlledTermAction[];
  /** Whether the set admits terms their source marks obsolete or retired. Absent means `false`. */
  includeInactive?: boolean;
  /** Composed rules carried by a bound controlled-term field (mutually exclusive with `constraints`). */
  composed?: ComposedCodedRules;
}
