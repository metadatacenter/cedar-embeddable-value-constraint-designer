# Changelog

## Unreleased

- Initial standalone `cedar-embeddable-value-constraint-designer` package shipping both `<cedar-embeddable-value-constraint-designer>` (CEVCD) and its sibling `<cedar-embeddable-term-picker>` (CETP) from a single zoneless Angular bundle.
- Extracted `<cedar-embeddable-value-constraint-designer>` out of `cedar-embeddable-designer` and folded `cedar-embeddable-term-picker` into this repository as a sibling custom element.
- A branch constraint can state its scope as `operator`: `is-a` selects the root and its descendants, `descendant-of` selects the descendants without the root, and `descendant-leaf` selects only the descendants that have no children. An absent `operator` selects as `is-a` does. The constraint table offers the choice beside the branch depth.
- A constraint set can state `includeInactive: true` to admit terms their source marks obsolete or retired. The constraint table offers it as a toggle, and warns when the set names a term known to be obsolete while it excludes such terms.
- Validation errors identify the affected controls and tabs. Selecting a summary entry focuses its control. A host finding whose JSON Pointer identifies a control, such as `/schema:identifier`, `/_annotations/<name>` or `/_valueConstraints/minValue`, is placed the same way, and `revealValidationFinding` returns false for a location the designer has no control for.
- Host warnings are summarized as warnings, which leave saving open, and are counted apart from errors.
- Clearing a branch depth keeps the edit through tab changes and blocks saving until corrected.
- Mixed controlled terms retain the order supplied by the host.
- Recreating a control preserves the selected datatype, granularity and duration bounds. Switching type asks before discarding incomplete input.
- Text patterns retain their whitespace and line breaks. The validation report sets `pendingValidation` while a pattern check runs, and `canSave` stays false until it succeeds.
- The tab list supports arrow keys, Home and End. Annotation controls wrap on narrow screens and keep keyboard focus after removal.
