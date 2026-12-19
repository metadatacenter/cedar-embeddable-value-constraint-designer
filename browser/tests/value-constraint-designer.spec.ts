import { expect, test } from '@playwright/test';
import { classHit, results, source, stubHierarchy, stubSearch } from './support';

test('authors text and controlled-term value constraints and exposes public element API', async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: {
      class: results([classHit('DOID', 'melanoma')]),
    },
  }));
  await stubHierarchy(page, () => null);

  await page.goto('/');
  await page.evaluate(async () => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    await customElements.whenDefined('cedar-embeddable-term-picker');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: { terminologyBaseUrl: string };
      newArtifact: (family?: string) => void;
    };
    el.config = { terminologyBaseUrl: '/' };
    document.body.appendChild(el);
    el.newArtifact('iri');
  });

  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await host.getByLabel('Name', { exact: true }).fill('Melanoma terms');

  // Embedded sibling term picker works directly inside CEVCD's shadow tree without double-upgrade.
  const searchBox = host.locator('cetp-term-picker input[type=search]');
  await expect(searchBox).toBeVisible();
  await searchBox.fill('melanoma');
  await host.locator('cetp-term-picker .rowhead').first().waitFor();
  await host.locator('cetp-term-picker .rowhead').first().click();
  await host.locator('cetp-term-picker .child button.pick, cetp-term-picker .child').first().click();

  // Switch to text and verify currentArtifact / validateArtifact / canSave.
  await host.getByRole('button', { name: 'Text', exact: true }).click();
  const confirmDialog = host.locator('dialog.vc-confirm-dialog[open]');
  if (await confirmDialog.isVisible()) {
    await confirmDialog.getByRole('button', { name: 'Switch value constraint type' }).click();
  }
  await host.getByLabel('Minimum length').fill('4');

  const snapshot = await host.evaluate((node) => {
    const el = node as HTMLElement & {
      canSave: boolean;
      isDirty: boolean;
      currentArtifact: Record<string, unknown> | null;
      validateArtifact: (artifact: Record<string, unknown>) => { valid: boolean; canSave: boolean };
    };
    const artifact = el.currentArtifact;
    return {
      canSave: el.canSave,
      isDirty: el.isDirty,
      artifactType: artifact?.['@type'],
      artifactName: artifact?.['schema:name'],
      verdict: artifact ? el.validateArtifact(artifact) : null,
    };
  });

  expect(snapshot.canSave).toBe(true);
  expect(snapshot.isDirty).toBe(true);
  expect(snapshot.artifactType).toBe('https://schema.metadatacenter.org/core/ValueConstraint');
  expect(snapshot.artifactName).toBe('Melanoma terms');
  expect(snapshot.verdict).toMatchObject({ valid: true, canSave: true });
});

const DRAFT_YAML = [
  'type: value-constraint',
  'name: "Neoplasms"',
  'status: draft',
  'version: 0.0.1',
  'modelVersion: 1.7.0',
  'datatype: iri',
  'values:',
  '  - type: branch',
  '    sourceSystem: "bioportal"',
  '    sourceAcronym: "DOID"',
  '    sourceName: "DOID"',
  '    termBaseIri: "http://purl.obolibrary.org/obo/DOID_162"',
  '    termBaseLabel: "cancer"',
  '    termMaxDepth: 0',
  '  - type: class',
  '    sourceSystem: "bioportal"',
  '    sourceAcronym: "DOID"',
  '    termIri: "http://purl.obolibrary.org/obo/DOID_retired"',
  '    termType: class',
  '    termLabel: "retired disease"',
  '',
].join('\n');

test('edits a branch scope and admits obsolete terms, and both reach the saved artifact', async ({ page }) => {
  // Every read answers that the term is obsolete, which is how an expanded row learns it.
  await stubSearch(page, (body) => ({
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: { class: results([{ ...classHit('DOID', 'retired disease', { obsolete: true }), termIri: body.query }]) },
  }));
  await stubHierarchy(page, () => null);

  await page.goto('/');
  await page.evaluate(async () => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    await customElements.whenDefined('cedar-embeddable-term-picker');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: { terminologyBaseUrl: string };
      newArtifact: (family?: string) => void;
    };
    el.config = { terminologyBaseUrl: '/' };
    document.body.appendChild(el);
    el.newArtifact('iri');
  });
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  // A draft read from YAML, as an author importing one would: a branch, and a term its source has retired.
  await host.evaluate((node, yaml) => {
    (node as HTMLElement & { loadArtifact: (source: string) => void }).loadArtifact(yaml);
  }, DRAFT_YAML);

  const table = host.locator('cetp-constraint-table');
  await table.getByRole('button', { name: /cancer/ }).click();
  const scope = table.getByLabel('Branch scope');
  await expect(scope).toHaveValue('is-a');
  await scope.selectOption('descendant-leaf');
  await expect(table.locator('.constraint-scope')).toHaveText('Leaf terms only');

  await expect(table.locator('.obsolete-warning')).toHaveCount(0);
  await table.getByRole('button', { name: /retired disease/ }).click();
  const warning = table.locator('.obsolete-warning');
  await expect(warning).toContainText('retired disease is marked obsolete');
  await warning.getByRole('button', { name: 'Include retired / obsolete terms' }).click();
  await expect(warning).toHaveCount(0);
  await expect(table.getByRole('checkbox', { name: 'Include retired / obsolete terms' })).toBeChecked();

  const saved = await host.evaluate((node) => {
    const el = node as HTMLElement & { isDirty: boolean; currentArtifact: Record<string, unknown> | null };
    return { isDirty: el.isDirty, artifact: el.currentArtifact };
  });
  expect(saved.isDirty).toBe(true);
  const constraints = saved.artifact?.['_valueConstraints'] as { values: Array<Record<string, unknown>> } & {
    includeInactive?: boolean;
  };
  expect(constraints.includeInactive).toBe(true);
  expect(constraints.values.find((entry) => entry['type'] === 'branch')).toMatchObject({
    operator: 'descendant-leaf',
  });

  // Reloaded as published, the table states both rather than offering them as controls.
  await host.evaluate((node, artifact) => {
    const el = node as HTMLElement & { loadArtifact: (source: object) => void };
    el.loadArtifact({
      ...artifact,
      '@id': 'https://repo.metadatacenter.org/value-constraints/33333333-3333-4333-8333-333333333333',
      'bibo:status': 'bibo:published',
      'pav:version': '1.0.0',
    });
  }, saved.artifact!);
  await expect(table.locator('.include-inactive-pill')).toHaveText('Includes retired / obsolete terms');
  await expect(table.getByRole('checkbox')).toHaveCount(0);
  await expect(table.locator('.constraint-scope')).toHaveText('Leaf terms only');
  // A row keeps its open details when the same set is given again, so it is opened only where it is closed.
  const cancer = table.getByRole('button', { name: /cancer/ });
  if ((await cancer.getAttribute('aria-expanded')) !== 'true') await cancer.click();
  await expect(cancer).toHaveAttribute('aria-expanded', 'true');
  await expect(table.locator('.scope-editor')).toHaveText('Leaf terms only');
  await expect(table.locator('.scope-editor select')).toHaveCount(0);
});

const TUMOURS = 'https://repo.metadatacenter.org/value-constraints/88888888-8888-4888-8888-888888888888';
const BENIGN = 'https://repo.metadatacenter.org/value-constraints/99999999-9999-4999-8999-999999999999';

test('composes a reference, an intersection group and exclusions, and shows them published', async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: { class: results([classHit('DOID', 'melanoma')]) },
  }));
  await stubHierarchy(page, () => null);

  await page.goto('/');
  await page.evaluate(
    async ({ tumours, benign }) => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      await customElements.whenDefined('cedar-embeddable-term-picker');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        config: object;
        newArtifact: (family?: string) => void;
      };
      // The host's search over its published value constraints, which the designer filters.
      el.config = {
        terminologyBaseUrl: '/',
        searchValueConstraints: async () => [
          { id: tumours, version: '1.0.0', name: 'Tumours', status: 'bibo:published', datatype: 'iri' },
          { id: tumours, version: '1.1.0', name: 'Tumours', status: 'bibo:draft', datatype: 'iri' },
          { id: benign, version: '2.0.0', name: 'Benign neoplasms', status: 'bibo:published', datatype: 'iri' },
        ],
      };
      document.body.appendChild(el);
      el.newArtifact('iri');
    },
    { tumours: TUMOURS, benign: BENIGN },
  );

  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await host.getByLabel('Name', { exact: true }).fill('Composed neoplasms');

  // A flat draft shows two buttons and a closed Exclude line beneath the picker, and nothing else.
  const exclude = host.locator('details.vc-exclude');
  await expect(exclude).not.toHaveAttribute('open', '');
  await expect(exclude.locator('summary')).toHaveText('Exclude terms or value constraints…');
  await expect(host.locator('.vc-intersection-card')).toHaveCount(0);

  // Reference a published revision found through the host's search.
  await host.getByRole('button', { name: 'Reference value constraint…' }).click();
  const referenceDialog = host.locator('dialog.vc-reference-dialog');
  await expect(referenceDialog).toBeVisible();
  await referenceDialog.getByLabel('Search published value constraints').fill('neoplasm');
  await referenceDialog.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(referenceDialog.locator('.vc-reference-reason')).toHaveText(
    'Only a published revision can be referenced.',
  );
  await referenceDialog.getByRole('button', { name: 'Select Tumours, version 1.0.0' }).click();
  await expect(referenceDialog).toHaveCount(0);
  const references = host.locator('.vc-composition-part');
  await expect(references.locator('.vc-operand-label')).toContainText('Tumours');
  await expect(references.locator('.vc-version-badge')).toHaveText('Version 1.0.0');

  // An intersection group: one term chosen in the dialog's picker, which is not yet enough.
  await host.getByRole('button', { name: 'Add intersection group…' }).click();
  const termDialog = host.locator('dialog.vc-term-dialog');
  await expect(termDialog).toBeVisible();
  const dialogPicker = termDialog.locator('cetp-term-picker');
  await dialogPicker.locator('input[type=search]').fill('melanoma');
  await dialogPicker.locator('.rowhead').first().click();
  await dialogPicker.locator('.child.pick').first().click();
  await dialogPicker.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(dialogPicker.locator('cetp-constraint-table .constraint-label')).toHaveText(['melanoma']);
  await dialogPicker.getByRole('button', { name: 'Done' }).click();
  await expect(termDialog).toHaveCount(0);
  const card = host.getByRole('region', { name: 'Intersection group 1' });
  await expect(card.locator('.ced-field-error')).toHaveText('An intersection group needs at least two operands.');
  await card.getByRole('button', { name: 'Reference value constraint…' }).click();
  await referenceDialog.getByRole('button', { name: 'Search', exact: true }).click();
  await referenceDialog.getByRole('button', { name: 'Select Tumours, version 1.0.0' }).click();
  await expect(card.locator('.ced-field-error')).toHaveCount(0);
  await expect(card.locator('.vc-operand')).toHaveCount(2);

  // Exclude a published revision; the section then names what it holds.
  await exclude.locator('summary').click();
  await expect(exclude).toHaveAttribute('open', '');
  await exclude.getByRole('button', { name: 'Exclude value constraint…' }).click();
  await expect(referenceDialog.locator('h3')).toHaveText('Exclude a published value constraint');
  await referenceDialog.getByRole('button', { name: 'Search', exact: true }).click();
  await referenceDialog.getByRole('button', { name: 'Select Benign neoplasms, version 2.0.0' }).click();
  await expect(exclude.locator('summary')).toHaveText('Excluded terms and value constraints');
  await expect(exclude.locator('.vc-operand-label')).toContainText('Benign neoplasms');

  const saved = await host.evaluate((node) => {
    const el = node as HTMLElement & { canSave: boolean; isDirty: boolean; currentArtifact: Record<string, unknown> };
    return { canSave: el.canSave, isDirty: el.isDirty, artifact: el.currentArtifact };
  });
  expect(saved.canSave).toBe(true);
  expect(saved.isDirty).toBe(true);
  const constraints = saved.artifact['_valueConstraints'] as {
    values: Array<Record<string, unknown>>;
    exclude: Array<Record<string, unknown>>;
  };
  expect(constraints.values).toEqual([
    { type: 'reference', id: TUMOURS, version: '1.0.0' },
    {
      type: 'intersection',
      of: [expect.objectContaining({ type: 'class' }), { type: 'reference', id: TUMOURS, version: '1.0.0' }],
    },
  ]);
  expect(constraints.exclude).toEqual([{ type: 'reference', id: BENIGN, version: '2.0.0' }]);

  // Removing the reference is an edit; the intersection keeps the value list nonempty.
  await references.getByRole('button', { name: /^Remove Tumours/ }).click();
  await expect(host.locator('.vc-composition-part')).toHaveCount(0);

  // Published, the composition reads as text, with no controls.
  await host.evaluate((node, artifact) => {
    (node as HTMLElement & { loadArtifact: (source: object) => void }).loadArtifact({
      ...artifact,
      '@id': 'https://repo.metadatacenter.org/value-constraints/33333333-3333-4333-8333-333333333333',
      'bibo:status': 'bibo:published',
      'pav:version': '1.0.0',
    });
  }, saved.artifact);
  const published = host.locator('.vc-composition--readonly');
  await expect(published.locator('.vc-composition-heading')).toHaveText([
    'Referenced value constraints',
    'All of:',
    'Excluding:',
  ]);
  await expect(published.locator('.vc-version-badge')).toHaveText(['Version 1.0.0', 'Version 1.0.0', 'Version 2.0.0']);
  await expect(published.getByRole('button')).toHaveCount(0);
  await expect(host.locator('details.vc-exclude')).toHaveCount(0);
  await expect(host.locator('cetp-term-picker')).toHaveCount(0);
});
