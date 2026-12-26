import type { ConstraintLinks } from './constraint-links';

/**
 * The `POST /search` contract, as the terminology server serves it.
 *
 * Keys are the versioned value-constraint specification's, which is the point of them: a hit is a
 * constraint entry plus the evidence for choosing it, so what the picker hands back needs no
 * translation. The design is in `cedar-development/ops/VERSIONING-ROADMAP.md`, "The Search API".
 */

/** The five kinds a controlled-term field can be constrained to. */
export const SEARCH_KINDS = ['ontology', 'branch', 'class', 'valueSet', 'property'] as const;

export type SearchKind = (typeof SEARCH_KINDS)[number];

/** What the tab strip shows, in the order it shows them. */
export const TAB_ORDER: readonly SearchKind[] = ['class', 'branch', 'ontology', 'valueSet', 'property'];

export interface VersionSelector {
  readonly id: string;
}

export interface SourceSelector {
  readonly sourceSystem?: string;
  readonly sourceAcronym: string;
  readonly version?: VersionSelector | 'latest';
}

export interface SearchQuery {
  readonly query: string;
  readonly types?: readonly SearchKind[];
  readonly sources?: readonly SourceSelector[] | undefined;
  readonly lang?: string;
  readonly page?: number;
  readonly pageSize?: number;
  /** Ask each source block for the versions it can be pinned to. Off unless a row is stepping. */
  readonly includeVersions?: boolean;
  /**
   * How to order the ontology results: `relevance` (the default) leads with a vocabulary named
   * after the query; `matches` ignores names and ranks by how many terms each matched.
   */
  readonly ontologyOrder?: 'relevance' | 'matches';
}

export interface VersionInfo {
  readonly id?: string;
  readonly effectiveDate?: string;
  readonly declaredVersion?: string;
  /**
   * Whether a later extraction of the same source bytes exists.
   *
   * Only ever set on a version a request pinned: the offered list holds the current extraction of
   * each release. A pin written before one was superseded still resolves, because a published
   * template has to keep meaning what it meant — so this is a thing to say, not to correct.
   */
  readonly superseded?: boolean;
}

/** How one source answered, said once rather than repeated on every hit from it. */
export interface SourceBlock {
  readonly links?: ConstraintLinks;
  readonly sourceSystem: string;
  readonly sourceAcronym: string;
  readonly sourceName?: string;
  readonly sourceIri?: string;
  readonly served: 'local' | 'proxied' | 'unavailable';
  /**
   * Which repository the release was ingested from — `bioportal`, `obofoundry`, a named OntoPortal
   * instance, or `url` for a direct download. Absent where the source was not served.
   *
   * Distinct from the constraint's source system, which decides how a source is resolved. This says
   * where the copy came from, which two vocabularies of the same name are told apart by.
   */
  readonly authority?: string;
  readonly authorityLabel?: string;
  readonly pinnable: boolean;
  readonly mode?: 'unversioned';
  readonly warning?: string;
  readonly version?: VersionInfo;
  /** How many versions the store holds, so a row knows whether stepping back is possible. */
  readonly versionCount?: number;
  /** The versions themselves, newest first, when the request asked for them. */
  readonly versions?: readonly VersionInfo[];
  readonly reason?: string;
}

export interface MatchedLabel {
  readonly label: string;
  readonly language?: string;
}

export interface TermRef {
  readonly termIri: string;
  readonly termLabel?: string;
}

interface HitBase {
  readonly links?: ConstraintLinks;
  readonly sourceSystem: string;
  readonly sourceAcronym: string;
  readonly matchType?: string;
  readonly matchedLabels?: readonly MatchedLabel[];
}

export interface ClassHit extends HitBase {
  readonly type: 'class';
  readonly termIri: string;
  readonly termType: string;
  readonly termLabel: string;
  readonly obsolete: boolean;
  readonly replacedBy?: TermRef;
  readonly hasChildren: boolean;
  readonly descendantCount: number;
  /** The chain from a root down to the class, which is what separates one "Disease" from another. */
  readonly path?: readonly TermRef[];
  /** Direct parents of a scoped identifier hit in the served release. */
  readonly parents?: readonly TermRef[];
  /** Every other name the source records for it: synonyms, other languages, alternative labels. */
  readonly names?: readonly MatchedLabel[];
  /**
   * What the source says the term means, where it says anything.
   *
   * The evidence that settles a choice between terms of one name — GENEPIO offers "disease" from
   * three upstream vocabularies and a label cannot tell them apart. Absent for about half the
   * corpus, which asserts no definition at all.
   */
  readonly definition?: string;
  /** True when the term IRI is known to belong to another ontology (imported/reused). */
  readonly imported?: boolean;
}

export interface BranchHit extends HitBase {
  readonly type: 'branch';
  readonly termBaseIri: string;
  readonly termBaseLabel: string;
  readonly descendantCount: number;
  readonly obsolete: boolean;
  readonly path?: readonly TermRef[];
  readonly examples?: readonly TermRef[];
  readonly names?: readonly MatchedLabel[];
  /** True when the branch IRI is known to belong to another ontology (imported/reused). */
  readonly imported?: boolean;
}

export interface OntologyHit extends HitBase {
  readonly type: 'ontology';
  readonly termCount?: number;
  readonly matchCount?: number;
}

export interface ValueSetHit extends HitBase {
  readonly type: 'valueSet';
  readonly termBaseIri: string;
  readonly termBaseLabel?: string;
  readonly termCount?: number;
  readonly matchedTerms?: readonly TermRef[];
}

export type PropertyKind = 'object' | 'datatype' | 'annotation';
export interface PropertyHit extends HitBase {
  readonly type: 'property';
  readonly termIri: string;
  readonly termLabel: string;
  readonly propertyKind: PropertyKind;
  readonly obsolete: boolean;
  readonly hasChildren: boolean;
  /** Exact ontology snapshot that supplied this property. */
  readonly versionId: string;
}
export interface PropertySummary {
  readonly iri: string;
  readonly kind: PropertyKind;
  readonly label: string;
  readonly obsolete: boolean;
  readonly hasChildren: boolean;
}
export interface PropertyDetail extends Omit<PropertySummary, 'hasChildren'> {
  readonly parents: readonly string[];
  readonly literals: readonly { predicate: string; lang: string; value: string }[];
}
export interface PropertyHierarchy {
  readonly selected: { sourceAcronym: string; versionId: string; property: PropertyDetail };
  readonly ancestors: readonly PropertyDetail[];
  readonly children: readonly PropertySummary[];
  readonly offset: number;
}
/**
 * A hit, discriminated by `type` — a union rather than one shape with optional everything, so a
 * row that reads `termBaseIri` cannot be handed a class.
 */
export type Hit = ClassHit | BranchHit | OntologyHit | ValueSetHit | PropertyHit;

/**
 * What the picker emits: the entry the author chose, carrying the version they pinned.
 *
 * A hit is a constraint entry plus the evidence for choosing it, and this is the entry with the one
 * thing the search could not know — which version the author settled on. Absent means latest, which
 * freeze-on-publish resolves when the template is published. The name and IRI of the entry's source
 * come with it, since a hit leaves them to its source's block and a constraint records them.
 */
export type SelectedConstraint = Hit & {
  readonly version?: VersionInfo;
  readonly sourceName?: string;
  readonly sourceIri?: string;
};

export interface TypeResults {
  readonly totalCount: number;
  readonly countCapped: boolean;
  /** Rows once identical labels are folded together. Present for the terms results only. */
  readonly distinctLabelCount?: number;
  readonly distinctLabelCountCapped?: boolean;
  readonly page: number;
  readonly pageSize: number;
  readonly collection: readonly Hit[];
  /**
   * How many entries the server sent, where the picker left some of them out as unusable. A list
   * ends at a page the server sent short, so this, not what remains, says whether one did.
   */
  readonly receivedCount?: number;
}

/**
 * Why one kind of result is missing: a sentence the server wrote, or a phrase of the picker's own
 * identified by its translation key.
 *
 * The same shape as the picker's `Message`, stated here rather than imported because this file is
 * compiled into the published declarations on its own.
 */
export type ResultsMissing = string | { readonly key: string; readonly params?: Readonly<Record<string, unknown>> };

export interface SearchResponse {
  readonly errors?: Partial<Record<SearchKind, ResultsMissing>>;
  readonly query: string;
  readonly sources: readonly SourceBlock[];
  readonly results: Partial<Record<SearchKind, TypeResults>>;
}

export function isClassHit(hit: Hit): hit is ClassHit {
  return hit.type === 'class';
}

export function isBranchHit(hit: Hit): hit is BranchHit {
  return hit.type === 'branch';
}

export function isOntologyHit(hit: Hit): hit is OntologyHit {
  return hit.type === 'ontology';
}

export function isValueSetHit(hit: Hit): hit is ValueSetHit {
  return hit.type === 'valueSet';
}

/** Where a term sits in its ontology: the chain above it, and what hangs directly below. */
export interface Hierarchy {
  readonly links?: ConstraintLinks;
  readonly sourceAcronym: string;
  readonly termIri: string;
  readonly termLabel: string;
  /** Root first, ending at the term's parent. Absent where the term is a root of its ontology. */
  readonly path?: readonly TermRef[];
  readonly children?: readonly HierarchyChild[];
  readonly childCount: number;
  /** Where the returned children start, so the rest can be asked for. */
  readonly offset?: number;
  readonly descendantCount: number;
  /** What the source says the term itself means, where it says anything. */
  readonly definition?: string;
  /** True when the term IRI is known to belong to another ontology (imported/reused). */
  readonly imported?: boolean;
}

export interface HierarchyChild {
  readonly links?: ConstraintLinks;
  readonly termIri: string;
  /** Absent where the source gives the term no label, as the server leaves out what it does not have. */
  readonly termLabel?: string;
  readonly hasChildren: boolean;
  readonly descendantCount: number;
  /** What the source says it means, where it says anything. */
  readonly definition?: string;
  /** True when the term IRI is known to belong to another ontology (imported/reused). */
  readonly imported?: boolean;
}

/** One line of the tree drawn under a marked term. */
export interface TreeRow {
  readonly links?: ConstraintLinks | undefined;
  readonly key: string;
  readonly acronym: string;
  readonly iri: string;
  readonly label: string;
  readonly depth: number;
  /** The term the panel belongs to, drawn as the one the rest is arranged around. */
  readonly self: boolean;
  /** On the chain from the root down to that term, rather than off to one side of it. */
  readonly onSpine: boolean;
  readonly open: boolean;
  readonly loading: boolean;
  readonly hasChildren: boolean;
  readonly descendantCount: number;
  /** What the source says this term means, so the panel can state the one selected. */
  readonly definition?: string | undefined;
  /**
   * How many of this node's children are on screen, and how many it has.
   *
   * Both, rather than only the number held back: a capped list that does not say it is capped reads
   * as the whole of what the node has, and a reader who scans it and does not find a term concludes
   * the release lacks it. DOID's "disease" has 194 children and 100 arrive at a time.
   */
  readonly shown: number;
  readonly total: number;
  /**
   * Where the row stands among its siblings, counted from 1, and how many siblings there are.
   *
   * The indent shows both, and a reader who cannot see it hears them instead. The siblings are the
   * rows drawn under one parent. An open parent that holds more children than it shows reports how
   * many it has, so that count is the set's size and the rows not yet read are part of it.
   */
  readonly position: number;
  readonly setSize: number;
  /** In a scoped tree: whether this node is one of the query's matches or a step on the way to one. */
  readonly match?: boolean;
}

/** What a marked row would put on the field, said in a phrase. */
export interface Selection {
  /**
   * What kind of thing was chosen, for the heading over the summary.
   *
   * A constraint on one term and a constraint on everything under it are different constraints, and
   * a heading reading only "Selected" left that to be inferred from the phrasing below it.
   */
  readonly noun: 'term' | 'branch' | 'ontology' | 'valueSet' | 'property';
  readonly what: string;
  /** How much a branch or a value set brings with it. Absent for a term, an ontology, and a property. */
  readonly descendants?: number | undefined;
  readonly acronym: string;
  /** The source the chosen thing comes from, by the system and acronym that address it. */
  readonly source: { readonly sourceSystem: string; readonly sourceAcronym: string };
  /** Where a term the field's own list defines comes from, or null for a term from a vocabulary. */
  readonly listSource: string | null;
  readonly version: string;
  /** Whether the author chose that release, rather than it being whatever is current. */
  readonly pinned: boolean;
  /** The rest of what a pinned constraint records: the release's date and its content hash. */
  readonly effectiveDate?: string | undefined;
  readonly id?: string | undefined;
  /** Whether a later extraction of the pinned release's bytes has since corrected it. */
  readonly superseded?: boolean | undefined;
  /** What the source says the chosen term means, where it says anything. */
  readonly definition?: string | undefined;
  /** What addresses it: the term's or property's IRI, a branch's or value set's base IRI, or the ontology's IRI. */
  readonly iri?: string | undefined;
}

/** Picker surface where a shadow-logged selection occurred. */
export type SelectionSurface = 'termFold' | 'branchFold' | 'ontologyTab' | 'narrowingPanel';

/**
 * Body of `POST /search/selections`: one non-PII ontology/term pick with its shown position.
 * Uses the same source and 0-based offset vocabulary as `POST /search`.
 */
export interface SearchSelection {
  readonly query: string;
  readonly surface: SelectionSurface;
  readonly authority?: string;
  readonly sourceAcronym: string;
  readonly termIri?: string;
  readonly shownRank: number;
  readonly foldSize: number;
  readonly offset: number;
  readonly narrowed: boolean;
  readonly sessionId: string;
}
