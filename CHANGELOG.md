# Changelog

## Unreleased

- Initial standalone `cedar-embeddable-value-constraint-designer` package shipping both `<cedar-embeddable-value-constraint-designer>` (CEVCD) and its sibling `<cedar-embeddable-term-picker>` (CETP) from a single zoneless Angular bundle.
- Extracted `<cedar-embeddable-value-constraint-designer>` out of `cedar-embeddable-designer` and folded `cedar-embeddable-term-picker` into this repository as a sibling custom element.
- A branch constraint can state its scope as `operator`: `is-a` selects the root and its descendants, `descendant-of` selects the descendants without the root, and `descendant-leaf` selects only the descendants that have no children. An absent `operator` selects as `is-a` does. The constraint table offers the choice beside the branch depth.
- A constraint set can state `includeInactive: true` to admit terms their source marks obsolete or retired. The constraint table offers it as a toggle, and warns when the set names a term known to be obsolete while it excludes such terms.
