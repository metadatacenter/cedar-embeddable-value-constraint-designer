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
