export type {
  BranchConstraint,
  BranchOperator,
  ClassConstraint,
  ControlledTermAction,
  ControlledTermConfig,
  ControlledTermSet,
  ControlledTermVersionRef,
  OntologyConstraint,
  PropertyConstraint,
  ValueSetConstraint,
} from './search/constraint-set';
export type { ConstraintLinks } from './search/constraint-links';
import type { ControlledTermSet } from './search/constraint-set';
/**
 * The contract an embedding page programs against for both custom elements shipped by this
 * package: `<cedar-embeddable-value-constraint-designer>` and `<cedar-embeddable-term-picker>`.
 *
 * Re-exported from `search/search-types`, `search/constraint-set` and `search/constraint-links`,
 * which import only from beside them, so every path a host's compiler follows from here is inside
 * the published package. The package carries every declaration this reaches and refuses one that
 * imports a package, and its check compiles a host against the staged package alone.
 *
 * Types only, with no runtime values. The shipped bundle is a script that registers custom
 * elements and exports nothing at all, so a `const` declared here would satisfy a host's compiler
 * and then be `undefined` at runtime — which is also why the tag names below appear only in
 * `HTMLElementTagNameMap` rather than as exported strings.
 */
export type {
  BranchHit,
  ClassHit,
  Hit,
  MatchedLabel,
  OntologyHit,
  PropertyHit,
  PropertyKind,
  SearchKind,
  SelectedConstraint,
  SourceSelector,
  TermRef,
  ValueSetHit,
  VersionInfo,
  VersionSelector,
} from './search/search-types';

import type { SearchKind, SelectedConstraint, SourceSelector } from './search/search-types';

/** The languages CEVCD and its sibling term picker speak. */
export type CevcdLanguage = 'en' | 'hu';

/** Compatibility alias for hosts programming against the sibling term picker. */
export type CetpLanguage = CevcdLanguage;

/**
 * One value constraint a host's search returns, for a curator to reference or exclude. Only a
 * published (`bibo:published`) controlled-term (`iri`) revision can be referenced, so the designer
 * offers every other result as unavailable, and offers none that is the value constraint being edited.
 */
export interface CevcdValueConstraintSummary {
  /** The value constraint's IRI, such as `https://repo.metadatacenter.org/value-constraints/<uuid>`. */
  id: string;
  /** The exact published version, such as `1.0.0`. */
  version: string;
  name?: string;
  /** The revision's `bibo:status`. */
  status?: string;
  /** The revision's datatype: `iri` for a controlled-term value constraint. */
  datatype?: string;
}

/** Configuration accepted by `<cedar-embeddable-value-constraint-designer>`. */
export interface CevcdConfig {
  /**
   * Base URL for controlled-term search. A missing trailing slash is normalized.
   * Unset or invalid, controlled-term search fails closed without issuing network requests.
   */
  terminologyBaseUrl?: string;
  /**
   * Embedding with a host-provided heading (for example, Workspace's preview dialog).
   * Hides CEVCD's identity header card and outer frame while keeping the description and tabs.
   */
  previewMode?: boolean;
  /**
   * Searches the host's published value constraints by text, for a curator referencing or excluding
   * one. Unset, the designer asks for the identifier and exact version instead.
   */
  searchValueConstraints?: (
    query: string,
  ) => Promise<readonly CevcdValueConstraintSummary[]> | readonly CevcdValueConstraintSummary[];
}

/** Options for adopting a saved value constraint without resetting inspection state. */
export interface CevcdLoadOptions {
  /** Retain the active tab when reloading a saved artifact. */
  preserveView?: boolean;
}

/** Exact numeric artifact atom; use String(value) to inspect it without rounding. */
export interface CevcdExactNumber {
  readonly cedarExactDecimal: true;
  toString(): string;
  toJSON(): unknown;
}

/** A JSON-serializable value, as it appears in a CEDAR value-constraint artifact. */
export type CevcdJsonValue = string | number | CevcdExactNumber | boolean | null | CevcdJsonObject | CevcdJsonValue[];

export interface CevcdJsonObject {
  [key: string]: CevcdJsonValue;
}

/** Datatype family authored by `<cedar-embeddable-value-constraint-designer>`. */
export type CevcdValueConstraintFamily = 'iri' | 'text' | 'numeric' | 'temporal' | 'duration' | 'boolean';

/** Host-supplied validation finding attached to the current value-constraint snapshot. */
export interface CevcdHostFinding {
  location: string;
  message: string;
  severity: 'error' | 'warning';
}

/** One validation issue in the value-constraint designer's draft. */
export interface CevcdValidationIssue {
  nodeId: number;
  path: number[];
  label: string;
  setting: string;
  tab: string;
  code: string;
  message: string;
  severity: 'error' | 'warning';
  source: 'model' | 'draft' | 'host';
  location?: string;
  /** True for a host finding whose location the designer has no control for. */
  unmapped?: boolean;
  shown: boolean;
}

/** Validation report for `<cedar-embeddable-value-constraint-designer>`. */
export interface CevcdValidationReport {
  valid: boolean;
  canSave: boolean;
  /** A pattern check is running. Saving resumes after the updated validationChange report. */
  pendingValidation?: boolean;
  issues: CevcdValidationIssue[];
}

/** One finding returned by `validateArtifact`. */
export interface CevcdArtifactFinding {
  code: string;
  category: 'structural' | 'constraint' | 'completeness' | 'verification';
  path: string;
  message: string;
  verificationStatus?: 'passed' | 'failed' | 'notChecked' | 'unavailable';
}

/** Verdict returned by `validateArtifact`. */
export interface CevcdArtifactVerdict {
  findings: CevcdArtifactFinding[];
  structurallyValid: boolean;
  canSave: boolean;
  valid: boolean;
  /** Compatibility alias of `valid`. */
  isValid: boolean;
}

/**
 * `<cedar-embeddable-value-constraint-designer>`, as a host sees it.
 * Authors and inspects standalone CEDAR value-constraint artifacts.
 */
export interface CedarEmbeddableValueConstraintDesignerElement extends HTMLElement {
  config: CevcdConfig | null;
  get language(): CevcdLanguage;
  set language(value: CevcdLanguage | string | null);
  artifact: CevcdJsonObject | string | null;
  readOnly: boolean;
  loadArtifact(source: CevcdJsonObject | string, options?: CevcdLoadOptions): void;
  newArtifact(family?: CevcdValueConstraintFamily): void;
  readonly currentArtifact: CevcdJsonObject | null;
  readonly isDirty: boolean;
  readonly canSave: boolean;
  set validationFindings(findings: CevcdHostFinding[]);
  /**
   * Opens the tab holding the control that a JSON Pointer into the artifact identifies, such as
   * `/schema:identifier`, `/_annotations/<name>` or `/_valueConstraints/minValue`, and focuses the
   * control. Returns false, and changes nothing, for a location the designer has no control for.
   */
  revealValidationFinding(location: string): boolean;
  readonly validationReport: CevcdValidationReport;
  validate(): CevcdValidationReport;
  validateArtifact(artifact: CevcdJsonObject, kind?: 'value-constraint'): CevcdArtifactVerdict;

  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'artifactChange',
    listener:
      ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CevcdJsonObject>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'validationChange',
    listener:
      | ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CevcdValidationReport>) => unknown)
      | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;

  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'artifactChange',
    listener:
      ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CevcdJsonObject>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'dirtyChange',
    listener: ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<boolean>) => unknown) | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'validationChange',
    listener:
      | ((this: CedarEmbeddableValueConstraintDesignerElement, event: CustomEvent<CevcdValidationReport>) => unknown)
      | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
}

/** One validation issue in the picker's editable constraint set. */
export interface CetpValidationIssue {
  path: string;
  code: string;
  row?: number;
}

/** Validation report for the picker's editable constraint set. */
export interface CetpValidationReport {
  valid: boolean;
  issues: CetpValidationIssue[];
}

/** Configuration or network diagnostic emitted on the picker's `diagnostic` event. */
export interface CetpDiagnostic {
  severity: 'error' | 'warning';
  code: string;
  message: string;
}

/**
 * The sibling term picker, as a host sees it.
 *
 * `terminologyBaseUrl` is required for terminology search: unset or blank, the picker fails closed
 * without sending requests to the host page's origin (pass `"/"` to target a same-origin proxy).
 */
export interface CedarEmbeddableTermPickerElement extends HTMLElement {
  query: string;
  /**
   * The language of every string the picker shows, `en` unless set. Also settable as the
   * `language` attribute, and changeable at any time. A tag with a region, such as `hu-HU`, is read
   * by its language, and any other value falls back to `en`.
   */
  get language(): CetpLanguage;
  set language(value: CetpLanguage | string | null);
  /**
   * The enabled types. When they are omitted, `constraints` mode enables all five, `constraint` mode
   * every kind but `property`, and `term` mode `class` alone. An empty array enables none.
   */
  termTypes?: readonly SearchKind[];
  /** Maximum table entries; omitted means unlimited. */
  maximumTerms?: number;
  /**
   * Term mode only emits individual terms, for a field's default value, and never shows the table.
   * Also settable as the `selection-mode` attribute. A value other than these three is read as
   * `constraints`, the default.
   */
  selectionMode: 'constraint' | 'constraints' | 'term';
  /**
   * Inline authoring mode: hides the modal Cancel/Done footer and emits `constraintsSelected`
   * live after each edit. Also settable as the `inline` attribute. Defaults to false.
   */
  inline: boolean;
  /**
   * Read-only display mode: shows only the constraint table without search or editing controls.
   * Also settable as the `read-only` attribute. Defaults to false.
   */
  readOnly: boolean;
  /**
   * Whether ontology rows offer and show per-ontology exclusions. Also settable as the
   * `ontology-exclusions` attribute. Defaults to true.
   */
  ontologyExclusions: boolean;
  /**
   * Whether the table offers and states the inactive-term policy. Also settable as the
   * `inactive-policy` attribute. Defaults to true.
   */
  inactivePolicy: boolean;
  constraintSet: ControlledTermSet;
  /** Fixed vocabulary scope; empty means search all sources. */
  sources: readonly SourceSelector[];
  /**
   * The constraints of the field a term is chosen for. In term mode the search looks only within
   * the ones that hold terms, and takes precedence over `sources`.
   */
  fieldConstraints?: ControlledTermSet;
  terminologyBaseUrl: string | null;
  /** Suppress selection reporting without disabling search. Defaults to false. */
  disableSelectionTelemetry: boolean;
  /** Read-only validation report for the editable constraint set. */
  readonly validationReport: CetpValidationReport;

  addEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'constraintsChanged',
    listener: (event: CustomEvent<void>) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'constraintsSelected',
    listener: (event: CustomEvent<ControlledTermSet>) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'selected',
    listener: (event: CustomEvent<SelectedConstraint>) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'cancelled',
    listener: (event: CustomEvent<void>) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: 'diagnostic',
    listener: (event: CustomEvent<CetpDiagnostic>) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;

  removeEventListener<K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (this: HTMLElement, event: HTMLElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'constraintsChanged',
    listener: (event: CustomEvent<void>) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'constraintsSelected',
    listener: (event: CustomEvent<ControlledTermSet>) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'selected',
    listener: (event: CustomEvent<SelectedConstraint>) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'cancelled',
    listener: (event: CustomEvent<void>) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: 'diagnostic',
    listener: (event: CustomEvent<CetpDiagnostic>) => void,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
}

declare global {
  interface Window {
    /** Promise for the page-wide CEVCD Angular bootstrap that claimed registration. */
    cedarEmbeddableValueConstraintDesignerBootstrap?: Promise<unknown>;
    /** Version of the CEVCD bundle that won the page-wide bootstrap slot. */
    cedarEmbeddableValueConstraintDesignerVersion?: string;
  }

  interface HTMLElementTagNameMap {
    'cedar-embeddable-value-constraint-designer': CedarEmbeddableValueConstraintDesignerElement;
    'cedar-embeddable-term-picker': CedarEmbeddableTermPickerElement;
  }
}
