import { readFileSync } from 'node:fs';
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
        // The artifact stores no reference's name, so a reloaded reference reads it from the host.
        loadValueConstraint: async (id: string, version?: string) => ({
          id,
          version: version ?? '',
          name: id === tumours ? 'Tumours' : 'Benign neoplasms',
          description: id === tumours ? 'Malignant and benign tumours.' : null,
          status: 'bibo:published',
          datatype: 'iri',
        }),
        openValueConstraint: (id: string) => {
          (window as unknown as { opened: string[] }).opened = [
            ...((window as unknown as { opened?: string[] }).opened ?? []),
            id,
          ];
        },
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
  await expect(references.locator('.vc-reference-name')).toHaveText('Tumours');
  await expect(references.locator('.vc-reference-meta')).toHaveText('1.0.0 · Published');
  await references.getByRole('button', { name: 'Open the value constraint', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toEqual([TUMOURS]);

  // An intersection group: one term chosen in the dialog's picker, which is not yet enough.
  await host.getByRole('button', { name: 'Add intersection group…' }).click();
  const termDialog = host.locator('dialog.vc-term-dialog');
  await expect(termDialog).toBeVisible();
  const dialogPicker = termDialog.locator('cetp-term-picker');
  await dialogPicker.locator('input[type=search]').fill('melanoma');
  await dialogPicker.locator('.rowhead').first().click();
  await dialogPicker.locator('.child.pick').first().click();
  await dialogPicker.getByRole('button', { name: 'Select term', exact: true }).click();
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
  await expect(published.locator('.vc-reference-name')).toHaveText(['Tumours', 'Tumours', 'Benign neoplasms']);
  await expect(published.locator('.vc-reference-meta')).toHaveText([
    '1.0.0 · Published',
    '1.0.0 · Published',
    '2.0.0 · Published',
  ]);
  await expect(published.locator('.vc-reference-description').first()).toHaveText('Malignant and benign tumours.');
  // Open is the one control a published composition offers, on each reference.
  await expect(published.getByRole('button')).toHaveCount(3);
  await expect(published.getByRole('button', { name: 'Open the value constraint', exact: true })).toHaveCount(3);
  await expect(host.locator('details.vc-exclude')).toHaveCount(0);
  await expect(host.locator('cetp-term-picker')).toHaveCount(0);
});

test('the excluded-terms dialog keeps its buttons in view, closes from its corner and asks before terms are lost', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 600 });
  const names = ['melanoma', ...Array.from({ length: 30 }, (_, index) => `melanoma ${index}`)];
  await stubSearch(page, () => ({
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: { class: results(names.map((name) => classHit('DOID', name))) },
  }));
  await stubHierarchy(page, () => null);
  await page.goto('/');
  await page.evaluate(async () => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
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
  const exclude = host.locator('details.vc-exclude');
  await exclude.locator('summary').click();
  const trigger = exclude.getByRole('button', { name: 'Choose excluded terms…', exact: true });
  const dialog = host.locator('dialog.vc-term-dialog[open]');
  const search = dialog.locator('input[type=search]');
  const close = dialog.getByRole('button', { name: 'Close', exact: true });
  const question = page.getByRole('alertdialog', { name: 'Discard your changes?', exact: true });

  // A dialog with nothing to lose closes at once, from its button and from Escape.
  await trigger.click();
  await expect(search).toBeFocused();
  await close.click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(search).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  await trigger.click();
  await search.fill('melanoma');
  await dialog.locator('.rowhead').first().click();
  await dialog.locator('.child.pick').first().click();
  await dialog.getByRole('button', { name: 'Select term', exact: true }).click();
  await expect(dialog.locator('.constraint-label')).toHaveText(['melanoma']);

  // The title and the two buttons stay, and the results scroll between them.
  const box = (await dialog.boundingBox())!;
  const footer = (await dialog.locator('footer.actions').boundingBox())!;
  expect(footer.y + footer.height).toBeGreaterThan(box.y + box.height - 3);
  expect(await dialog.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1);
  await expect(dialog.getByRole('button', { name: 'Done', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(close).toBeInViewport({ ratio: 1 });

  // Escape inside the picker asks, and a second Escape keeps the terms.
  await search.focus();
  await page.keyboard.press('Escape');
  await expect(question).toContainText('The excluded terms you changed have not been applied.');
  await expect(question.getByRole('button', { name: 'Keep editing', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(search).toBeFocused();

  // A browser that refuses a second prevention closes the dialog itself. It comes back and asks.
  await dialog.evaluate((element) => (element as HTMLDialogElement).close());
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Keep editing', exact: true }).click();
  await expect(dialog.locator('.constraint-label')).toHaveText(['melanoma']);

  await close.click();
  await question.getByRole('button', { name: 'Discard changes', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(exclude).toContainText('Nothing is excluded.');
});

const MELANOMA_IRI = 'http://purl.obolibrary.org/obo/DOID_1909';
const DOID_IRI = 'http://purl.obolibrary.org/obo/doid.owl';
const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

/** Three exclusions of one label: a pin with every fact, a pin at another system, and the latest release. */
const SAME_LABEL_EXCLUSIONS_YAML = [
  'type: value-constraint',
  'id: "https://repo.metadatacenter.org/value-constraints/66666666-6666-4666-8666-666666666666"',
  'name: "Cancers"',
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
  'exclude:',
  '  - type: class',
  '    sourceSystem: "bioportal"',
  '    sourceAcronym: "DOID"',
  `    sourceIri: "${DOID_IRI}"`,
  '    version:',
  `      id: "${HASH_A}"`,
  '      effectiveDate: "2026-06-01"',
  '      declaredVersion: "2026-05-30"',
  `    termIri: "${MELANOMA_IRI}"`,
  '    termType: class',
  '    termLabel: "melanoma"',
  '  - type: class',
  '    sourceSystem: "agroportal"',
  '    sourceAcronym: "DOID"',
  '    version:',
  `      id: "${HASH_B}"`,
  `    termIri: "${MELANOMA_IRI}"`,
  '    termType: class',
  '    termLabel: "melanoma"',
  '  - type: class',
  '    sourceSystem: "bioportal"',
  '    sourceAcronym: "DOID"',
  `    termIri: "${MELANOMA_IRI}"`,
  '    termType: class',
  '    termLabel: "melanoma"',
  '',
].join('\n');

test('lists excluded terms as collapsed constraint rows that expand to every stored fact, and removes each by its own name', async ({
  page,
}) => {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  await stubHierarchy(page, () => null);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await page.evaluate(async (yaml) => {
    const tag = 'cedar-embeddable-value-constraint-designer';
    await customElements.whenDefined(tag);
    const el = document.createElement(tag) as HTMLElement & { config: object; loadArtifact: (source: string) => void };
    el.config = { terminologyBaseUrl: '/' };
    document.body.replaceChildren(el);
    el.loadArtifact(yaml);
  }, SAME_LABEL_EXCLUSIONS_YAML);
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  const exclude = host.locator('details.vc-exclude');
  await expect(exclude).toHaveAttribute('open', '');
  // The excluded terms take one constraint table, under the Exclude heading alone.
  const table = exclude.locator('cetp-constraint-table');
  await expect(table).toHaveCount(1);
  await expect(table.locator('thead th')).toHaveText(['Constraint', 'Source and release', 'Remove']);
  await expect(table.locator('h2')).toHaveCount(0);
  await expect(table.locator('input, select')).toHaveCount(0);
  const rows = table.locator('tbody tr:not(.constraint-details)');
  const facts = table.locator('tbody tr.constraint-details');
  await expect(rows).toHaveCount(3);
  await expect(rows.locator('.constraint-label')).toHaveText(['melanoma', 'melanoma', 'melanoma']);
  await expect(rows.locator('.constraint-kind')).toHaveText(['term', 'term', 'term']);

  // Every row starts collapsed, stating its source and release on one line with the hash abbreviated.
  const toggles = rows.locator('.constraint-toggle');
  await expect(toggles).toHaveCount(3);
  for (const toggle of await toggles.all()) await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(facts.locator('dl')).toHaveCount(0);
  for (const fact of await facts.all()) await expect(fact).toBeHidden();
  await expect(rows.locator('.source-release')).toHaveText([
    `DOID · BioPortal · 2026-05-30 · ${HASH_A.slice(0, 12)}`,
    `DOID · agroportal · pinned · ${HASH_B.slice(0, 12)}`,
    'DOID · BioPortal · latest',
  ]);
  await expect(rows.locator('code.hash')).toHaveCount(2);
  await expect(rows.nth(0).locator('code.hash')).toHaveAttribute('title', HASH_A);
  await expect(rows.nth(1).locator('code.hash')).toHaveAttribute('title', HASH_B);
  await expect(rows.nth(2).locator('.source-release em')).toHaveText('latest');

  // A collapsed row is as dense as a row of the Constraints table above it, in the same type.
  const reference = host.locator('cetp-term-picker cetp-constraint-table tbody tr:not(.constraint-details)').first();
  const density = (row: typeof reference) =>
    row.evaluate((node) => ({
      height: Math.round(node.getBoundingClientRect().height),
      fontSize: getComputedStyle(node.querySelector('.constraint-label')!).fontSize,
      kindStyle: getComputedStyle(node.querySelector('.constraint-kind')!).fontStyle,
      columns: Array.from(node.querySelectorAll('td'), (cell) => cell.getBoundingClientRect().left),
      icons: Array.from(node.querySelectorAll('svg'), (icon) => getComputedStyle(icon).color),
    }));
  await page.evaluate(() => document.fonts.ready);
  const referenceDensity = await density(reference);
  expect(referenceDensity.kindStyle).toBe('italic');
  for (const row of await rows.all()) expect(await density(row)).toEqual(referenceDensity);

  // Expanding states what the term stores, and asks the terminology server for nothing.
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  for (const toggle of await toggles.all()) {
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  }

  const pinned = {
    labels: ['IRI', 'Source', 'Ontology IRI', 'Release', 'Effective date', 'Content hash'],
    values: [MELANOMA_IRI, 'DOID · BioPortal', DOID_IRI, '2026-05-30', '2026-06-01', HASH_A],
    name: `Remove melanoma, IRI: ${MELANOMA_IRI}, Source: DOID · BioPortal, Ontology IRI: ${DOID_IRI}, Release: 2026-05-30, Effective date: 2026-06-01, Content hash: ${HASH_A}`,
  };
  const elsewhere = {
    labels: ['IRI', 'Source', 'Release', 'Content hash'],
    values: [MELANOMA_IRI, 'DOID · agroportal', 'pinned', HASH_B],
    name: `Remove melanoma, IRI: ${MELANOMA_IRI}, Source: DOID · agroportal, Release: pinned, Content hash: ${HASH_B}`,
  };
  const latest = {
    labels: ['IRI', 'Source', 'Release'],
    values: [MELANOMA_IRI, 'DOID · BioPortal', 'latest'],
    name: `Remove melanoma, IRI: ${MELANOMA_IRI}, Source: DOID · BioPortal, Release: latest`,
  };
  const expectRow = async (index: number, row: typeof pinned, scope = facts) => {
    await expect(scope.nth(index)).toBeVisible();
    await expect(scope.nth(index).locator('dt')).toHaveText(row.labels);
    await expect(scope.nth(index).locator('dd')).toHaveText(row.values);
  };
  await expectRow(0, pinned);
  await expectRow(1, elsewhere);
  await expectRow(2, latest);
  expect(requests).toEqual([]);
  for (const row of [pinned, elsewhere, latest]) {
    await expect(exclude.getByRole('button', { name: row.name, exact: true })).toHaveCount(1);
  }

  // Escape collapses a row and returns focus to its disclosure, which opens it again.
  await toggles.nth(1).focus();
  await page.keyboard.press('Escape');
  await expect(toggles.nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(toggles.nth(1)).toBeFocused();
  await expect(facts.nth(1)).toBeHidden();
  await expect(exclude).toHaveAttribute('open', '');
  await page.keyboard.press('Enter');
  await expectRow(1, elsewhere);

  // Every fact wraps inside its row, with nothing clipped or cut short, at phone and desktop widths.
  for (const width of [320, 375, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    // A label can fit inside its cell yet wrap a letter at a time beside a non-shrinking badge.
    for (const row of [reference, rows.first()]) {
      const labelWidth = await row
        .locator('.constraint-label')
        .evaluate((el) => el.getBoundingClientRect().width / parseFloat(getComputedStyle(el).fontSize));
      expect(labelWidth).toBeGreaterThan(3);
    }
    const layout = await table.evaluate((element) =>
      Array.from(element.querySelectorAll('tbody tr:not(.constraint-details)'), (line) => {
        const row = line.nextElementSibling!;
        const top = line.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        const button = line.querySelector('.constraint-row-actions button')!.getBoundingClientRect();
        const cells = [
          ...Array.from(row.querySelectorAll('dt, dd')),
          ...Array.from(line.querySelectorAll('.constraint-label, .source-release')),
        ];
        const hash = cells.find((cell) => /^[ab]{64}$/.test(cell.textContent?.trim() ?? ''));
        let hashLines = 0;
        if (hash) {
          const range = document.createRange();
          range.selectNodeContents(hash);
          hashLines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
        }
        return {
          left: Math.min(top.left, box.left),
          right: Math.max(top.right, box.right),
          buttonInside: button.left >= top.left - 0.5 && button.right <= top.right + 0.5 && button.width > 0,
          clipped: cells
            .filter((cell) => {
              const style = getComputedStyle(cell);
              return (
                cell.scrollWidth > cell.clientWidth + 1 ||
                style.textOverflow === 'ellipsis' ||
                style.whiteSpace === 'nowrap'
              );
            })
            .map((cell) => cell.textContent?.trim()),
          ellipsis: ((line.textContent ?? '') + (row.textContent ?? '')).includes('…'),
          hashLines,
        };
      }),
    );
    expect(layout).toHaveLength(3);
    for (const [index, row] of layout.entries()) {
      const context = `row ${index + 1} at ${width}px`;
      expect(row.left, context).toBeGreaterThanOrEqual(0);
      expect(row.right, context).toBeLessThanOrEqual(width);
      expect(row.buttonInside, context).toBe(true);
      expect(row.clipped, context).toEqual([]);
      expect(row.ellipsis, context).toBe(false);
    }
    // A 64-character release identifier is shown whole, so a phone width wraps it.
    if (width === 320) expect(layout[0]!.hashLines).toBeGreaterThan(1);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Removing one exclusion leaves the others, which share its label, untouched and still expanded.
  await exclude.getByRole('button', { name: elsewhere.name, exact: true }).click();
  await expect(rows).toHaveCount(2);
  await expectRow(0, pinned);
  await expectRow(1, latest);
  await expect(exclude.getByRole('button', { name: elsewhere.name, exact: true })).toHaveCount(0);
  // Focus moves to the Remove control that took the removed row's place.
  await expect(exclude.getByRole('button', { name: latest.name, exact: true })).toBeFocused();
  const saved = await host.evaluate(
    (node) => (node as HTMLElement & { currentArtifact: Record<string, unknown> }).currentArtifact,
  );
  const stored = JSON.stringify((saved['_valueConstraints'] as { exclude: unknown[] }).exclude);
  expect((saved['_valueConstraints'] as { exclude: unknown[] }).exclude).toHaveLength(2);
  expect(stored).toContain(HASH_A);
  expect(stored).not.toContain(HASH_B);
  expect(stored).not.toContain('agroportal');

  // Read-only, the same rows start collapsed with no Remove column, and expand to the same facts.
  await host.evaluate((node) => ((node as HTMLElement & { readOnly: boolean }).readOnly = true));
  const readOnlyTable = host.locator('.vc-exclude-readonly cetp-constraint-table');
  await expect(readOnlyTable).toHaveCount(1);
  await expect(readOnlyTable.locator('thead th')).toHaveText(['Constraint', 'Source and release']);
  const readOnlyToggles = readOnlyTable.locator('.constraint-toggle');
  await expect(readOnlyToggles).toHaveCount(2);
  await expect(readOnlyTable.locator('dl')).toHaveCount(0);
  // The disclosure of each row is the one control a read-only exclusion offers.
  await expect(host.locator('.vc-exclude-readonly').getByRole('button')).toHaveCount(2);
  for (const toggle of await readOnlyToggles.all()) {
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await toggle.click();
  }
  const published = readOnlyTable.locator('tbody tr.constraint-details');
  await expect(published).toHaveCount(2);
  await expectRow(0, pinned, published);
  await expectRow(1, latest, published);
  await expect(published.locator('em')).toHaveText(['latest']);
  for (const width of [320, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await published.evaluateAll(
      (items, w) =>
        items.some(
          (item) =>
            item.getBoundingClientRect().right > w ||
            Array.from(item.querySelectorAll('dt, dd')).some((cell) => cell.scrollWidth > cell.clientWidth + 1),
        ),
      width,
    );
    expect(overflow, `published exclusions at ${width}px`).toBe(false);
  }

  // The labels follow the active language.
  await host.evaluate((node) => node.setAttribute('language', 'hu'));
  await expect(published.nth(1).locator('dt')).toHaveText(['IRI-azonosító', 'Forrás', 'Kiadás']);
  await expect(published.nth(1).locator('dd')).toHaveText([MELANOMA_IRI, 'DOID · BioPortal', 'legújabb']);
});

const MELANOMA_YAML = [
  'type: value-constraint',
  'id: "https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555"',
  'name: "Melanomas"',
  'status: draft',
  'version: 0.0.1',
  'modelVersion: 1.7.0',
  'datatype: iri',
  'includeInactive: true',
  'values:',
  '  - type: class',
  '    sourceSystem: "bioportal"',
  '    sourceAcronym: "DOID"',
  '    termIri: "http://purl.obolibrary.org/obo/DOID_1909"',
  '    termType: class',
  '    termLabel: "melanoma"',
  '',
].join('\n');

interface ExpandBody {
  valueConstraints: Record<string, unknown>;
  filter?: string;
  limit: number;
  offset: number;
  activeOnly: boolean;
  lang?: string;
}

/** A page of `total` terms as the terminology server answers, the first of each page obsolete. */
function expansionPage(body: ExpandBody, total: number, totalCapped = false): object {
  const count = Math.max(0, Math.min(body.limit, total - body.offset));
  return {
    status: 'complete',
    total,
    totalCapped,
    offset: body.offset,
    limit: body.limit,
    members: Array.from({ length: count }, (_, i) => ({
      iri: `http://purl.obolibrary.org/obo/DOID_${1000 + body.offset + i}`,
      code: `DOID:${1000 + body.offset + i}`,
      display: i === 1 ? `melanoma, "type" ${body.offset + i + 1}` : `melanoma ${body.offset + i + 1}`,
      system: 'http://purl.obolibrary.org/obo/doid.owl',
      version: '2026-11-01',
      inactive: i === 0,
      sourceAcronym: 'DOID',
    })),
    diagnostics: [],
  };
}

test('keeps the complete term IRI readable when the designer is embedded in a narrow host', async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  const iri = 'http://purl.bioontology.org/ontology/ISSVA/ISSVA_004';
  await page.route('**/value-constraints/expand', async (route) => {
    const response = expansionPage(route.request().postDataJSON() as ExpandBody, 1);
    await route.fulfill({
      json: {
        ...response,
        members: [{ iri, display: 'Anomaly of communication', sourceAcronym: 'ISSVA', code: 'ISSVA_004' }],
      },
    });
  });
  await page.goto('/');
  await page.evaluate(async (yaml) => {
    const tag = 'cedar-embeddable-value-constraint-designer';
    await customElements.whenDefined(tag);
    const el = document.createElement(tag) as HTMLElement & { config: object; loadArtifact: (source: string) => void };
    el.config = { terminologyBaseUrl: '/' };
    document.body.replaceChildren(el);
    el.loadArtifact(yaml);
  }, MELANOMA_YAML);
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await host.getByRole('tab', { name: 'Preview', exact: true }).click();
  const cell = host.locator('.vc-term-table tbody td.vc-term-iri');
  await expect(cell).toHaveText(iri);
  // The page may be wide while its embedded designer is narrow. A table can fit the page
  // and still leave only a character per line in its final column.
  for (const width of [343, 288, 468, 1056]) {
    await host.evaluate((node, w) => (node.style.width = w + 'px'), width);
    const layout = await cell.evaluate((node) => {
      const text = document.createRange();
      text.selectNodeContents(node);
      const table = node.closest('table')!;
      return {
        lines: new Set(Array.from(text.getClientRects(), (rect) => rect.top)).size,
        tableWidth: table.getBoundingClientRect().width,
        brokenHeading: Array.from(table.querySelectorAll('th')).some((heading) => {
          const range = document.createRange();
          range.selectNodeContents(heading);
          return range.getClientRects().length > heading.innerText.split(/\s+/).length;
        }),
        overflow: Array.from(table.querySelectorAll('th,td')).some((c) => c.scrollWidth > c.clientWidth + 1),
      };
    });
    expect(layout.tableWidth).toBeLessThanOrEqual(width);
    expect(layout.brokenHeading).toBe(false);
    expect(layout.overflow).toBe(false);
    expect(layout.lines).toBeGreaterThan(0);
    expect(layout.lines, '52-character IRI at host width ' + width).toBeLessThanOrEqual(width < 500 ? 8 : 3);
  }
});

test('previews the terms a draft admits: filters, pages, states the safety limit and downloads them', async ({
  page,
}) => {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  const requests: ExpandBody[] = [];
  await page.route('**/value-constraints/expand', async (route) => {
    const body = route.request().postDataJSON() as ExpandBody;
    requests.push(body);
    const answer = body.filter === 'mel' ? expansionPage(body, 3) : expansionPage(body, 50_000, true);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
  });

  await page.goto('/');
  await page.evaluate(async (yaml) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: object;
      loadArtifact: (source: string) => void;
    };
    el.config = { terminologyBaseUrl: '/' };
    document.body.appendChild(el);
    el.loadArtifact(yaml);
  }, MELANOMA_YAML);
  const host = page.locator('cedar-embeddable-value-constraint-designer');

  await host.getByRole('tab', { name: 'Preview', exact: true }).click();
  const status = host.locator('.vc-preview-status');
  await expect(status).toHaveText('Showing 1–50 of 50,000 matching terms');
  expect(requests[0]).toEqual({
    valueConstraints: {
      values: [expect.objectContaining({ type: 'class', termIri: 'http://purl.obolibrary.org/obo/DOID_1909' })],
      includeInactive: true,
    },
    limit: 50,
    offset: 0,
    activeOnly: false,
    lang: 'en',
  });
  await expect(host.locator('.vc-preview p.vc-notice--warning')).toHaveText(
    'The server stopped at its safety limit of 50,000 terms. Matching terms beyond it were not enumerated.',
  );
  const rows = host.locator('.vc-term-table tbody tr');
  await expect(rows).toHaveCount(50);
  await expect(rows.first().locator('.vc-obsolete-badge')).toHaveText('Obsolete');

  await host.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(status).toHaveText('Showing 51–100 of 50,000 matching terms');
  await host.getByRole('button', { name: 'Previous', exact: true }).click();
  await expect(status).toHaveText('Showing 1–50 of 50,000 matching terms');

  await host.getByLabel('Active terms only').check();
  await expect.poll(() => requests.at(-1)?.activeOnly).toBe(true);
  await host.getByLabel('Active terms only').uncheck();
  await expect.poll(() => requests.at(-1)?.activeOnly).toBe(false);

  // The capped download holds the first 5,000 rows, fetched 200 at a time, and says so.
  const csvDownload = page.waitForEvent('download');
  await host.getByRole('button', { name: 'Download CSV' }).click();
  const csv = await csvDownload;
  expect(csv.suggestedFilename()).toBe('Melanomas-terms.csv');
  const csvText = readFileSync((await csv.path())!, 'utf8');
  const csvRows = csvText.split('\r\n');
  expect(csvRows[0]).toBe('iri,code,display,system,version,inactive,sourceAcronym');
  expect(csvRows[2]).toBe(
    'http://purl.obolibrary.org/obo/DOID_1001,DOID:1001,"melanoma, ""type"" 2",http://purl.obolibrary.org/obo/doid.owl,2026-11-01,false,DOID',
  );
  expect(csvRows).toHaveLength(5002);
  await expect(host.locator('.vc-preview-export')).toHaveText(
    'The download holds the first 5,000 matching terms. The server stopped at its safety limit of 50,000 terms, so more terms may match.',
  );

  const beforeFilter = requests.length;
  await host.getByLabel('Filter terms').fill('mel');
  await host.getByLabel('Filter terms').press('Enter');
  await expect(status).toHaveText('Showing 1–3 of 3 matching terms');
  // Enter and the pause after typing ask once between them.
  await page.waitForTimeout(400);
  expect(requests.slice(beforeFilter).map((body) => body.filter)).toEqual(['mel']);
  await expect(host.locator('.vc-preview p.vc-notice--warning')).toHaveCount(0);
  await expect(host.getByRole('button', { name: 'Next', exact: true })).toBeDisabled();

  const jsonDownload = page.waitForEvent('download');
  await host.getByRole('button', { name: 'Download JSON' }).click();
  const json = JSON.parse(readFileSync((await (await jsonDownload).path())!, 'utf8'));
  expect(json).toMatchObject({ status: 'complete', total: 3, totalCapped: false, truncated: false, diagnostics: [] });
  expect(json.members).toHaveLength(3);
  await expect(host.locator('.vc-preview-export')).toHaveText('');
});

test('compares a published revision with its previous version', async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  await page.goto('/');
  await page.evaluate(async (yaml) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: object;
      loadArtifact: (source: object | string) => void;
      currentArtifact: Record<string, unknown>;
    };
    const calls: string[][] = [];
    (window as unknown as { diffCalls: string[][] }).diffCalls = calls;
    el.config = {
      terminologyBaseUrl: '/',
      diffValueConstraints: async (id: string, against: string) => {
        calls.push([id, against]);
        await new Promise((resolve) => setTimeout(resolve, 100));
        return {
          status: 'complete',
          beforeTotal: 1200,
          afterTotal: 1203,
          sharedCount: 1190,
          totalCapped: false,
          truncated: true,
          addedCount: 13,
          removedCount: 10,
          newlyObsoleteCount: 1,
          labelsChangedCount: 1,
          pathsChangedCount: 40,
          metadataChangedCount: 0,
          added: [
            {
              iri: 'http://purl.obolibrary.org/obo/DOID_9',
              code: 'DOID:9',
              display: 'nodular melanoma',
              inactive: false,
            },
          ],
          removed: [{ iri: 'http://purl.obolibrary.org/obo/DOID_8', display: 'old melanoma', inactive: false }],
          newlyObsolete: [
            { iri: 'http://purl.obolibrary.org/obo/DOID_7', display: 'retired melanoma', inactive: true },
          ],
          labelsChanged: [
            {
              iri: 'http://purl.obolibrary.org/obo/DOID_6',
              beforeDisplay: 'skin melanoma',
              afterDisplay: 'cutaneous melanoma',
            },
          ],
          pathsChanged: ['http://purl.obolibrary.org/obo/DOID_PATH'],
          metadataChanged: [],
          diagnostics: [],
        };
      },
    };
    document.body.appendChild(el);
    el.loadArtifact(yaml);
    el.loadArtifact({
      ...el.currentArtifact,
      'bibo:status': 'bibo:published',
      'pav:version': '2.0.0',
      'pav:previousVersion': 'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444',
    });
  }, MELANOMA_YAML);
  const host = page.locator('cedar-embeddable-value-constraint-designer');

  await host.getByRole('tab', { name: 'Version', exact: true }).click();
  const compare = host.getByRole('button', { name: 'Compare with previous version' });
  await compare.click();
  await expect(host.locator('.vc-diff-status')).toHaveText('Comparing versions…');
  await expect(host.locator('.vc-diff-section summary')).toHaveText([
    'Added (13)',
    'Removed (10)',
    'Newly obsolete (1)',
    'Labels changed (1)',
  ]);
  expect(await page.evaluate(() => (window as unknown as { diffCalls: string[][] }).diffCalls)).toEqual([
    [
      'https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555',
      'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444',
    ],
  ]);
  await expect(host.locator('.vc-diff .vc-notice--warning')).toHaveText(
    'Showing the first 1 changes in each section. The counts include every change.',
  );
  await expect(host.locator('.vc-diff')).not.toContainText('DOID_PATH');

  await host.locator('.vc-diff-section summary', { hasText: 'Added' }).click();
  await expect(host.locator('details[data-section="added"] tbody tr')).toHaveCount(1);
  await expect(host.locator('details[data-section="added"] tbody td').first()).toHaveText('nodular melanoma');
  await host.locator('.vc-diff-section summary', { hasText: 'Labels changed' }).click();
  await expect(host.locator('details[data-section="labelsChanged"] .vc-label-change')).toHaveText(
    /skin melanoma\s*changed to\s*cutaneous melanoma/,
  );
});
