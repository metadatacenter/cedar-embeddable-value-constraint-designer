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
