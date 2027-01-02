# Changelog

## [Unreleased]

## [1.0.5] - 2027-01-02

Aligns with `cedar-model-typescript-library@1.0.43`.

### Changed

- Each level of the term picker's tree is indented by 16px. The indent was `0.9rem`, which followed the embedding page's root font size.
- Dialogs leave 16px on each side of the window, or 8px in a window at most 600px wide. The confirmation and value constraint dialogs left 12px, and the others left 16px in a narrow window.
- Removes retired value-constraint actions and value-set tabs so the designer and term picker use supported terminology sources and standalone IRIs.
- Keeps listed answers separate from ontology lookups in constraint previews.

### Fixed

- The term picker's ontology filter takes the whole height of a window at 400% zoom and scrolls. **Clear all**, **Cancel** and **Apply** were out of reach.
- Reports self-referencing value constraints clearly even when the reference spells the identifier with different scheme or host casing.
- Keeps the sticky footer from overlapping search results and keeps release buttons clear of the footer across constraint tabs.

## [1.0.4] - 2026-12-28

Aligns with `cedar-model-typescript-library@1.0.42`.

### Added

- `focus()` on the term picker moves the keyboard to its search box. A host that opens the picker in a dialog can call it as the dialog opens.
- Enter in the term picker's search box repeats a search that failed. So does **Try again**, which stands beside the failure.
- The term picker emits `discardRequested` when Escape is pressed on edits that have not been applied. The host asks the author whether the edits may go, and removes the picker if they may.
- `subject` tells the term picker what its rows are: `constraints`, `properties` or `types`. The table, the search box and the messages use that word. A picker that offers properties alone uses `properties` without being told.
- The dialogs that choose excluded terms and the terms of an intersection group have a close button. It and Escape ask before they discard changes. Cancel still discards them at once.
- A term is excluded from an ontology by typing its name. The list offers terms of that ontology at the constraint's release. A web address still works, and terms already excluded are listed by name.

### Changed

- A term with others under it offers **Select term** and **Select branch**. The tab the author is on decides which of the two is the main button.
- Done waits once when a result is open and has not been added, and names that result. A second Done finishes without it.
- The term picker has no close button of its own. The host supplies one.
- The hierarchy is one Tab stop. The arrow keys, Home and End move through its terms, and the left and right arrow keys close and open them.
- In a short dialog the constraint table gives up height first, and an opened result scrolls up until its buttons show.
- A picker of one term shows the same hierarchy as the constraints dialog, with the picked term's identifier and definition beside it.
- Each property result names its ontology.
- A closed branch row shows a depth limit, such as `2 levels`.
- An ontology row's count reads `38 matching terms`. It read `38 terms`, which looked like the ontology's size.
- An annotation's property must be an absolute IRI, such as `https://example.org/property`. The designer reports any other property at its input and does not save it, and it does not open an artifact that holds one.
- A value constraint with annotations states `"_annotations": "@nest"` in its `@context`. `validateArtifact` refuses an annotated artifact without that term. It reports the problem at `/@context/_annotations`, which `revealValidationFinding` opens on the Annotations tab.

### Fixed

- The arrow beside a property's release shows. It was white on white.
- A property result's accessible name holds the ontology as the row shows it, such as `RO · Relation Ontology`, so voice control reaches the row by its visible words.
- The dialogs that choose excluded terms and the terms of an intersection group keep Cancel and Done at the bottom. Results scrolled past below them.
- A constraint's name stays beside its kind in a narrow table and wraps there. It takes the line below only when one of its words needs the room.
- The focus outline of **Include retired / obsolete terms** fits the box. It was almost three times as tall.
- Selecting a property that is already in the table says so. The message asked the author to remove it first.
- One result whose address is not a valid IRI no longer makes the whole search fail. The picker leaves that result out.
- A release chosen for one term no longer applies to terms chosen from other results.
- An exclusion typed and not yet added is kept when the author presses Done.
- The picker warns about an obsolete term added at an older release.
- The details of a whole ontology show its release and effective date after the constraint is reopened.
- The ontology filter stays inside the dialog that holds the picker, above Cancel and Done.
- An answer that a list defines itself no longer reads as `LOCAL · BioPortal · latest`. The constraint table, the excluded terms, the term picker and the preview show `caDSR` for a caDSR permissible value and `Defined in this list` for any other such answer.
- Shared `--cedar-*` tokens set on an ancestor of the designer now reach it. The element declared the tokens itself and hid the page's values.

## [1.0.3] - 2026-12-25

Aligns with `cedar-model-typescript-library@1.0.41`.

### Removed

- The value constraint designer no longer exposes the Categories tab or `categorySource` configuration property. Remove that setting and manage categories on the stored artifact in the host application.

### Fixed

- The term picker retries rate-limited requests for up to 30 seconds, respecting the server's requested delay.

## [1.0.2] - 2026-12-24

Aligns with `cedar-model-typescript-library@1.0.41`.

- Keep unapplied picker edits when Escape is pressed. Dialog hosts can check for the `cetp-pending` attribute when focus is outside the picker. Explicit Cancel still discards the changes.
- Show and change a value constraint's categories on a Categories tab when the host supplies `categorySource`. When adding a category replaces another, announce both.
- Identify the source of search results that have no version.
- Move to Angular 22.3.4 and ngx-translate 18.2.0.

## [1.0.1] - 2026-12-21

Aligns with `cedar-model-typescript-library@1.0.40`.

- Mark current-only sources as unversioned in the term picker and constraint designer and explain coverage limits. Hide release selection for these sources.
- Show excluded terms, preserve source and release details and improve keyboard focus and narrow-screen layouts.
- Improve handling of host references, draft state, response validation and expansion exports.

## [1.0.0] - 2026-12-20

Aligns with `cedar-model-typescript-library@1.0.39`.

- Initial standalone `cedar-embeddable-value-constraint-designer` package shipping both `<cedar-embeddable-value-constraint-designer>` (CEVCD) and its sibling `<cedar-embeddable-term-picker>` (CETP) from a single zoneless Angular bundle.
- Extracted `<cedar-embeddable-value-constraint-designer>` out of `cedar-embeddable-designer` and folded `cedar-embeddable-term-picker` into this repository as a sibling custom element.
- A branch constraint can state its scope as `operator`: `is-a` selects the root and its descendants, `descendant-of` selects the descendants without the root, and `descendant-leaf` selects only the descendants that have no children. An absent `operator` selects as `is-a` does. The constraint table offers the choice beside the branch depth.
- A constraint set can state `includeInactive: true` to admit terms their source marks obsolete or retired. The constraint table offers it as a toggle, and warns when the set names a term known to be obsolete while it excludes such terms.
- A controlled-term value constraint can compose. Its `values` can reference the exact published revision `{ id, version }` of another controlled-term value constraint and hold one-level intersection groups of at least two terms, branches, ontologies or references. A top-level `exclude` list removes terms, branches, ontologies, references or intersection groups. The designer offers references and intersection groups beneath the term picker, and exclusions in a collapsible Exclude section. The new `searchValueConstraints` configuration callback lets a host offer its published value constraints for a curator to choose from.
- A referenced value constraint shows as the shared value constraint it is: its icon, name, version and publication status, and its description beneath them. The new `loadValueConstraint` configuration callback reads what the artifact does not store, and `openValueConstraint` adds an Open button. A reference the host cannot read shows as a shared or private value constraint rather than as its IRI.
- Per-ontology `exclusions` are retired on standalone value constraints. The designer no longer offers them, and moves any it is given to the top-level `exclude` list. The term picker keeps them by default; its new `ontologyExclusions` and `inactivePolicy` inputs let a host turn off per-ontology exclusions and the inactive-term policy.
- Validation errors identify the affected controls and tabs. Selecting a summary entry focuses its control. A host finding whose JSON Pointer identifies a control, such as `/schema:identifier`, `/_annotations/<name>` or `/_valueConstraints/minValue`, is placed the same way, and `revealValidationFinding` returns false for a location the designer has no control for.
- Host warnings are summarized as warnings, which leave saving open, and are counted apart from errors.
- Clearing a branch depth keeps the edit through tab changes and blocks saving until corrected.
- Mixed controlled terms retain the order supplied by the host.
- Recreating a control preserves the selected datatype, granularity and duration bounds. Switching type asks before discarding incomplete input.
- Text patterns retain their whitespace and line breaks. The validation report sets `pendingValidation` while a pattern check runs, and `canSave` stays false until it succeeds.
- The tab list supports arrow keys, Home and End. Annotation controls wrap on narrow screens and keep keyboard focus after removal.
- Preview expanded terms page by page, export them as CSV or JSON and compare versions of a constraint.
- Display the constraint in read-only mode and pass the active language to the host's comparison callback.
