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

```js
designer.config = {
  terminologyBaseUrl: '/terminology/',
  // Resolves to [{ id, version, name, status, datatype }, …].
  searchValueConstraints: (query) => fetchPublishedValueConstraints(query),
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
