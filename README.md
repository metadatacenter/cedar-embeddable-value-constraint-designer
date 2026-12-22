# CEDAR Embeddable Value Constraint Designer (CEVCD)

Reusable Web Components for authoring CEDAR value-constraint artifacts (`<cedar-embeddable-value-constraint-designer>`) and picking controlled-term constraints (`<cedar-embeddable-term-picker>`).

Both custom elements are registered from one self-contained, zoneless Angular bundle (following the same dual-element packaging pattern as `cedar-embeddable-editor` / `<cedar-embeddable-field>`).

## Install

```shell
npm install cedar-embeddable-value-constraint-designer
```

Development snapshots are published to CEDAR Nexus under `@org.metadatacenter/cedar-embeddable-value-constraint-designer`.

## Usage

Load the script once on the host page:

```html
<script src="cedar-embeddable-value-constraint-designer.js"></script>
```

Or use the host-fonts variant when the host page already registers `@org.metadatacenter/cedar-design-tokens` fonts:

```html
<script src="cedar-embeddable-value-constraint-designer.host-fonts.js"></script>
```

### Value Constraint Designer (`<cedar-embeddable-value-constraint-designer>`)

```html
<cedar-embeddable-value-constraint-designer></cedar-embeddable-value-constraint-designer>
<script>
  const designer = document.querySelector('cedar-embeddable-value-constraint-designer');
  designer.config = { terminologyBaseUrl: '/terminology/' };
  designer.newArtifact('iri');
  designer.addEventListener('artifactChange', (event) => {
    console.log('Updated value constraint', event.detail);
  });
</script>
```

A controlled-term value constraint can also reference other published value constraints, admit only the terms that every member of an intersection group admits, and exclude terms or whole value constraints. A curator names a referenced value constraint by its IRI and exact version. When the host supplies `searchValueConstraints`, the designer searches with it instead and offers only results whose `status` is `bibo:published` and whose `datatype` is `iri`.

The artifact stores only a reference's identifier and version. A host that supplies `loadValueConstraint` lets the designer show each reference by its name, version, publication status and description. The designer reads each revision once per page. A reference the host cannot read shows as a shared value constraint, or as a private one when the host rejects with `status` 401 or 403, with its IRI as a tooltip. A host that supplies `openValueConstraint` adds an Open button to each reference.

```js
designer.config = {
  terminologyBaseUrl: '/terminology/',
  // Resolves to [{ id, version, name, description, status, datatype }, …].
  searchValueConstraints: (query) => fetchPublishedValueConstraints(query),
  // Resolves to { id, version, name, description, status, datatype }, or null for no such revision.
  loadValueConstraint: (id, version) => fetchValueConstraintSummary(id, version),
  openValueConstraint: (id) => window.open(valueConstraintPage(id), '_blank', 'noopener'),
};
```

A repository can file its value constraints under categories. A host that supplies `categorySource` adds a Categories tab, which lists the value constraint's categories and lets a curator search for another to add. The host decides which categories the curator can add or remove. A change is saved when the curator makes it. It leaves the artifact as it is, so `isDirty` and `currentArtifact` do not change. `load` resolves to `null` for a value constraint the repository does not store yet, and the tab then asks the curator to save first.

```js
// Each call resolves to the categories as they now stand:
// { attached: [{ id, label, removable }], available: [{ id, label }], editable }.
// A rejected call shows its error message with a Retry button.
designer.config = {
  terminologyBaseUrl: '/terminology/',
  categorySource: {
    load: (artifactId, { signal }) => fetchCategories(artifactId, signal),
    add: (artifactId, categoryId) => addCategory(artifactId, categoryId),
    remove: (artifactId, categoryId) => removeCategory(artifactId, categoryId),
  },
};
```

### Sibling Term Picker (`<cedar-embeddable-term-picker>`)

```html
<cedar-embeddable-term-picker
  selection-mode="constraints"
  terminology-base-url="/terminology/"
></cedar-embeddable-term-picker>
```

## Coordinated Host Build

The package also ships `./integration` (`integration.mjs`), an AOT-compiled ES module with host fonts and externalized shared Angular, RxJS, translation, and model dependencies for coordinated host builds such as `cedar-template-designer`.

## Documentation

- [Installation and embedding guide](https://metadatacenter.readthedocs.io/en/latest/cedar-embeddable-value-constraint-designer/)
- [Development guide](docs/development.md)

## License

BSD-2-Clause. See [license.txt](license.txt).
