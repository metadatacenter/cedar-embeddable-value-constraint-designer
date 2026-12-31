import { expect, Locator, Page, test } from '@playwright/test';
import { results, source, stubHierarchy, stubSearch } from './support';

/**
 * The designer as an author meets it in a browser: what each control shows against what the draft
 * holds, what a narrow host draws, where an error is said and where a summary line leads, and how
 * the tabs answer the keyboard. Each control is read as drawn and compared with the artifact the
 * element reports, since a select that shows one value while the draft holds another passes every
 * test that reads only one of the two.
 */

interface Designer extends HTMLElement {
  config: { terminologyBaseUrl: string };
  language: string;
  readOnly: boolean;
  newArtifact(family?: string): void;
  loadArtifact(source: object | string): void;
  validateArtifact(artifact: object): { canSave: boolean; findings: { path: string; message: string }[] };
  revealValidationFinding(location: string): boolean;
  validationFindings: { location: string; message: string; severity: 'error' | 'warning' }[];
  readonly currentArtifact: Record<string, unknown> | null;
  readonly isDirty: boolean;
  readonly canSave: boolean;
}

async function openDesigner(page: Page, family = 'text'): Promise<Locator> {
  await page.goto('/');
  await page.evaluate(async (family) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    await customElements.whenDefined('cedar-embeddable-term-picker');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as Designer;
    el.config = { terminologyBaseUrl: '/' };
    document.body.appendChild(el);
    el.newArtifact(family);
  }, family);
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toBeVisible();
  return host;
}

/** What the element reports to its host. */
const state = (host: Locator) =>
  host.evaluate((node) => {
    const el = node as Designer;
    return { isDirty: el.isDirty, canSave: el.canSave, artifact: el.currentArtifact };
  });

const rules = async (host: Locator) =>
  ((await state(host)).artifact?.['_valueConstraints'] ?? {}) as Record<string, unknown>;

/** Leave the Constraint tab and come back, then lock and unlock the element: each redraws every control. */
async function redraw(host: Locator): Promise<void> {
  await host.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await host.getByRole('tab', { name: 'Constraint', exact: true }).click();
  await host.evaluate((node) => ((node as Designer).readOnly = true));
  await expect(host.locator('.vc-readonly-rules')).toBeVisible();
  await host.evaluate((node) => ((node as Designer).readOnly = false));
  await expect(host.locator('.vc-readonly-rules')).toHaveCount(0);
}

/**
 * Every error the page reports, so a handler that throws fails the test that provoked it. A fixture
 * that answers 404 is an answer, and the browser's note of it is not counted.
 */
function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource'))
      errors.push(message.text());
  });
  return errors;
}

/** The text an element draws, line breaks included. */
const drawnText = (element: Locator) => element.evaluate((node) => (node as HTMLElement).innerText);

test('selects whose options follow them show the value the artifact holds, after creation, edits and redraws', async ({
  page,
}) => {
  const host = await openDesigner(page, 'temporal');
  await host.getByLabel('Name', { exact: true }).fill('Visit date');
  const granularity = host.getByLabel('Granularity', { exact: true });
  // Year is the first option, which a select bound before its options are drawn falls back to.
  await expect(granularity.locator('option').first()).toHaveAttribute('value', 'year');
  await expect(granularity).toHaveValue('day');
  expect((await rules(host))['granularity']).toBe('day');

  await host.getByLabel('Temporal type', { exact: true }).selectOption('xsd:time');
  await expect.poll(async () => (await rules(host))['granularity']).toBe('second');
  await expect(granularity).toHaveValue('second');
  await host.evaluate((node) => {
    (node as Designer).validationFindings = [
      { location: '/_valueConstraints/granularity', severity: 'error', message: 'Use minutes' },
    ];
  });
  await expect(granularity).toHaveAttribute('aria-invalid', 'true');
  await expect(granularity).toHaveAccessibleDescription('Use minutes');
  await granularity.selectOption('minute');
  await redraw(host);
  await expect(granularity).toHaveValue('minute');
  expect((await rules(host))['granularity']).toBe('minute');

  await host.evaluate((node) => {
    const el = node as Designer;
    el.loadArtifact({
      '@id': 'https://repo.metadatacenter.org/value-constraints/1',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Count',
      'schema:description': '',
      'pav:version': '0.0.1',
      'bibo:status': 'bibo:draft',
      _valueConstraints: { datatype: 'xsd:int' },
    });
  });
  const datatype = host.locator('#vc-datatype');
  await expect(datatype).toHaveValue('xsd:int');
  await redraw(host);
  await expect(datatype).toHaveValue('xsd:int');
  expect((await rules(host))['datatype']).toBe('xsd:int');

  await host.evaluate((node) => (node as Designer).newArtifact('duration'));
  await host.getByLabel('Name', { exact: true }).fill('Window');
  const coarsest = host.getByRole('combobox', { name: 'Coarsest granularity', exact: true });
  const finest = host.getByRole('combobox', { name: 'Finest granularity', exact: true });
  await coarsest.selectOption('day');
  await finest.selectOption('hour');
  await redraw(host);
  await expect(coarsest).toHaveValue('day');
  await expect(finest).toHaveValue('hour');
  expect(await rules(host)).toMatchObject({ coarsestGranularity: 'day', finestGranularity: 'hour' });
});

test('a cleared branch depth leaves the designer unsaved and unsavable, and its edits survive until it recovers', async ({
  page,
}) => {
  await stubSearch(page, () => ({ sources: [source('DOID')], results: { class: results([]) } }));
  await stubHierarchy(page, () => null);
  const errors = pageErrors(page);
  const host = await openDesigner(page, 'iri');
  await host.evaluate((node) =>
    (node as Designer).loadArtifact(
      [
        'type: value-constraint',
        'name: "Neoplasms"',
        'status: draft',
        'version: 0.0.1',
        'modelVersion: 1.7.0',
        'datatype: iri',
        'values:',
        '  - type: branch',
        '    vocabulary:',
        '      system: "bioportal"',
        '      acronym: "DOID"',
        '      name: "DOID"',
        '    termBaseIri: "http://purl.obolibrary.org/obo/DOID_162"',
        '    termBaseLabel: "cancer"',
        '    termMaxDepth: 0',
        '',
      ].join('\n'),
    ),
  );
  const table = host.locator('cetp-constraint-table');
  const open = async () => {
    const row = table.getByRole('button', { name: /cancer/ });
    if ((await row.getAttribute('aria-expanded')) !== 'true') await row.click();
  };
  await open();
  const depth = table.getByLabel('Branch depth', { exact: true });
  await depth.fill('');
  await depth.dispatchEvent('change');
  await expect.poll(() => state(host)).toEqual({ isDirty: true, canSave: false, artifact: null });
  await expect(host.locator('details.validation-summary summary')).toHaveText('1 error — fix before saving');

  // The scope is chosen while the depth is still empty, and a change of tab keeps both.
  await table.getByLabel('Branch scope', { exact: true }).selectOption('descendant-leaf');
  await host.getByRole('tab', { name: 'Metadata', exact: true }).click();
  await host.getByRole('tab', { name: 'Constraint', exact: true }).click();
  const summary = host.locator('details.validation-summary');
  await summary.locator('summary').click();
  await summary.getByRole('button').click();
  await expect(depth).toBeFocused();
  await expect(depth).toHaveValue('');
  await expect(depth).toHaveAttribute('aria-invalid', 'true');
  await expect(table.getByLabel('Branch scope', { exact: true })).toHaveValue('descendant-leaf');
  expect(await state(host)).toEqual({ isDirty: true, canSave: false, artifact: null });

  await depth.fill('2');
  await depth.dispatchEvent('change');
  await expect.poll(async () => (await state(host)).canSave).toBe(true);
  const values = (await rules(host))['values'] as Record<string, unknown>[];
  expect(values[0]).toMatchObject({ type: 'branch', termMaxDepth: 2, operator: 'descendant-leaf' });
  await expect(host.locator('details.validation-summary')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('switching type asks before discarding an invalid duration, and a lock withdraws the question', async ({
  page,
}) => {
  const host = await openDesigner(page, 'duration');
  await host.getByLabel('Name', { exact: true }).fill('Window');
  const days = host.getByRole('group', { name: 'Minimum duration', exact: true }).getByLabel('Days', { exact: true });
  await days.fill('x');
  await expect(days).toHaveAttribute('aria-describedby', 'vc-minValue-error');
  await host.locator('.validation-summary summary').click();
  await host.locator('.validation-summary button').click();
  await expect(days).toBeFocused();
  const dialog = host.locator('dialog.vc-confirm-dialog[open]');
  const text = host.getByRole('button', { name: 'Text', exact: true });

  await text.click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep current type', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(text).toBeFocused();
  await expect(days).toHaveValue('x');
  await expect(host.getByRole('button', { name: 'Duration', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await text.click();
  await expect(dialog).toBeVisible();
  await host.evaluate((node) => ((node as Designer).readOnly = true));
  await expect(dialog).toHaveCount(0);
  await host.evaluate((node) => ((node as Designer).readOnly = false));
  await expect(host.getByRole('button', { name: 'Duration', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(days).toHaveValue('x');
  expect((await state(host)).isDirty).toBe(true);
});

for (const width of [375, 320]) {
  test(`an annotation row wraps within a ${width}px host without widening the page`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const host = await openDesigner(page, 'boolean');
    await host.getByRole('tab', { name: 'Annotations', exact: true }).click();
    await host.getByRole('button', { name: 'Add annotation', exact: true }).click();
    const row = host.locator('.vc-annotation-row');
    await expect(row).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    const hostBox = (await host.boundingBox())!;
    for (const control of await row.locator('input, select, button').all()) {
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(hostBox.x);
      expect(box.x + box.width).toBeLessThanOrEqual(hostBox.x + hostBox.width + 0.5);
    }
    // The value takes a line of its own beneath the property and its kind.
    const property = (await row.getByLabel('Property IRI', { exact: true }).boundingBox())!;
    const value = (await row.getByLabel('Annotation value', { exact: true }).boundingBox())!;
    expect(value.y).toBeGreaterThan(property.y + property.height - 1);
  });
}

test('an imported blank annotation can be located and repaired from the host verdict', async ({ page }) => {
  const host = await openDesigner(page);
  await host.getByLabel('Name', { exact: true }).fill('Code');
  const finding = await host.evaluate((node) => {
    const el = node as Designer;
    const current = el.currentArtifact!;
    const artifact = {
      ...current,
      '@context': { ...(current['@context'] as object), _annotations: '@nest' },
      _annotations: { 'https://example.org/a~b': { '@value': '' } },
    };
    const verdict = el.validateArtifact(artifact);
    el.loadArtifact(artifact);
    if (verdict.canSave || el.canSave || !verdict.findings[0]) throw new Error('Expected an incomplete annotation');
    return verdict.findings[0];
  });
  expect(await host.evaluate((node, path) => (node as Designer).revealValidationFinding(path), finding.path)).toBe(
    true,
  );
  const value = host.getByLabel('Annotation value', { exact: true });
  await expect(value).toBeFocused();
  await expect(value).toHaveAccessibleDescription(finding.message);
  await value.fill('Checked');
  expect(await state(host)).toMatchObject({
    canSave: true,
    artifact: { _annotations: { 'https://example.org/a~b': { '@value': 'Checked' } } },
  });
});

test('an annotation row keeps its one line on a desktop host', async ({ page }) => {
  const host = await openDesigner(page, 'boolean');
  await host.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await host.getByRole('button', { name: 'Add annotation', exact: true }).click();
  const row = host.locator('.vc-annotation-row');
  await expect(row).toBeVisible();
  const centres = await Promise.all(
    (await row.locator('input, select, button').all()).map(async (control) => {
      const box = (await control.boundingBox())!;
      return box.y + box.height / 2;
    }),
  );
  expect(centres).toHaveLength(4);
  expect(Math.max(...centres) - Math.min(...centres)).toBeLessThanOrEqual(1);
});

test('an error is said at its control and its tab, and the summary and the host reveal that control', async ({
  page,
}) => {
  const host = await openDesigner(page, 'text');
  await host.getByLabel('Name', { exact: true }).fill('Code');
  await host.getByRole('tab', { name: 'Annotations', exact: true }).click();
  await host.getByRole('button', { name: 'Add annotation', exact: true }).click();
  await host.getByLabel('Property IRI', { exact: true }).fill('http://www.w3.org/2000/01/rdf-schema#seeAlso');
  await host.getByLabel('Annotation value kind', { exact: true }).selectOption('iri');
  await host.getByLabel('Annotation value', { exact: true }).fill('not an iri');
  await host.getByRole('tab', { name: 'Version', exact: true }).click();

  const annotationsTab = host.getByRole('tab', { name: 'Annotations', exact: true });
  await expect(annotationsTab).toHaveClass(/has-errors/);
  await expect(annotationsTab).toHaveAttribute('aria-description', 'Contains errors');
  const summary = host.locator('details.validation-summary');
  await summary.locator('summary').click();
  await summary.getByRole('button', { name: 'Annotation 1 value: Annotation value must be a valid IRI.' }).click();
  await expect(annotationsTab).toHaveAttribute('aria-selected', 'true');
  const value = host.getByLabel('Annotation value', { exact: true });
  await expect(value).toBeFocused();
  await expect(value).toHaveAttribute('aria-invalid', 'true');
  await expect(value).toHaveAccessibleDescription('Annotation value must be a valid IRI.');
  await value.fill('https://example.org/see');

  await host.evaluate((node) => {
    (node as Designer).validationFindings = [
      { location: '/schema:identifier', message: 'This identifier is already taken.', severity: 'error' },
      { location: '/properties/elsewhere', message: 'Checked elsewhere.', severity: 'error' },
    ];
  });
  await summary.locator('summary').click();
  // A location the designer has no control for is listed as given, and leads nowhere.
  await expect(summary.locator('li span')).toHaveText('/properties/elsewhere: Checked elsewhere.');
  await summary.getByRole('button', { name: /^Schema identifier: This identifier is already taken\.$/ }).click();
  await expect(host.getByRole('tab', { name: 'Metadata', exact: true })).toHaveAttribute('aria-selected', 'true');
  const identifier = host.getByLabel('Schema identifier', { exact: true });
  await expect(identifier).toBeFocused();
  await expect(identifier).toHaveAccessibleDescription('This identifier is already taken.');

  const reveal = (location: string) =>
    host.evaluate((node, location) => (node as Designer).revealValidationFinding(location), location);
  expect(await reveal('/_valueConstraints/minLength')).toBe(true);
  await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(host.getByLabel('Minimum length', { exact: true })).toBeFocused();
  expect(await reveal('/properties/elsewhere')).toBe(false);
});

test('rule errors are said in the active language at the control that holds them', async ({ page }) => {
  const host = await openDesigner(page, 'text');
  await host.evaluate((node) => ((node as Designer).language = 'hu'));
  await host.getByLabel('Név', { exact: true }).fill('Kód');
  await host.getByLabel('Minimális hossz', { exact: true }).fill('5');
  const maximum = host.getByLabel('Maximális hossz', { exact: true });
  await maximum.fill('2');
  await expect(maximum).toHaveAttribute('aria-invalid', 'true');
  await expect(maximum).toHaveAccessibleDescription('A maximális hossz nem lehet kisebb a minimális hossznál.');
  await expect(host.getByRole('tab', { name: 'Megkötés', exact: true })).toHaveClass(/has-errors/);
  await expect(host.locator('details.validation-summary li')).toHaveText(
    'Maximális hossz: A maximális hossz nem lehet kisebb a minimális hossznál.',
  );

  await host.getByRole('button', { name: 'Szám', exact: true }).click();
  await host.locator('dialog.vc-confirm-dialog[open]').getByRole('button').last().click();
  const minimum = host.getByLabel('Minimális érték', { exact: true });
  await minimum.fill('sok');
  await expect(minimum).toHaveAccessibleDescription('Adjon meg egy számot tizedesponttal, például 12 vagy 0.5.');
  const summary = host.locator('details.validation-summary');
  await expect(summary).toContainText('Minimális érték');
  await expect(summary).not.toContainText(/[Ee]xpected|valid decimal|_valueConstraints/);
});

test('a host warning reads as a warning and leaves saving open', async ({ page }) => {
  const host = await openDesigner(page, 'text');
  await host.getByLabel('Name', { exact: true }).fill('Code');
  await host.evaluate((node) => {
    (node as Designer).validationFindings = [
      { location: '/_valueConstraints/minLength', message: 'Short codes are discouraged.', severity: 'warning' },
    ];
  });
  const summary = host.locator('details.validation-summary');
  await expect(summary).toHaveCount(1);
  await expect(summary).toHaveClass(/validation-summary--warning/);
  await expect(summary.locator('summary')).toHaveText('1 warning — warnings do not block saving');
  expect((await state(host)).canSave).toBe(true);
});

test('the tabs take one tab stop, follow the arrow keys, Home and End, and removing an annotation keeps focus', async ({
  page,
}) => {
  const host = await openDesigner(page, 'boolean');
  const tab = (name: string) => host.getByRole('tab', { name, exact: true });
  const panel = host.getByRole('tabpanel');
  await expect(panel).toHaveAccessibleName('Constraint');
  await tab('Constraint').focus();
  for (const [key, name] of [
    ['ArrowRight', 'Annotations'],
    ['End', 'Version'],
    ['ArrowRight', 'Constraint'],
    ['ArrowLeft', 'Version'],
    ['Home', 'Constraint'],
    ['ArrowRight', 'Annotations'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(tab(name)).toBeFocused();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await expect(tab(name)).toHaveAttribute('tabindex', '0');
    await expect(panel).toHaveAccessibleName(name);
  }
  await expect(host.locator('[role=tab][tabindex="0"]')).toHaveCount(1);
  await expect(tab('Constraint')).toHaveAttribute('aria-controls', (await panel.getAttribute('id'))!);

  const add = host.getByRole('button', { name: 'Add annotation', exact: true });
  await add.click();
  await add.click();
  const removes = host.getByRole('button', { name: 'Remove', exact: true });
  await removes.nth(1).click();
  await expect(removes).toHaveCount(1);
  await expect(removes.first()).toBeFocused();
  await removes.first().click();
  await expect(removes).toHaveCount(0);
  await expect(add).toBeFocused();
});

test('a pattern keeps its spaces and line breaks in the editor, the artifact and read-only mode', async ({ page }) => {
  const host = await openDesigner(page, 'text');
  await host.evaluate((node) =>
    (node as Designer).loadArtifact({
      '@id': 'https://repo.metadatacenter.org/value-constraints/1',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Lines',
      'schema:description': '',
      'pav:version': '0.0.1',
      'bibo:status': 'bibo:draft',
      _valueConstraints: { datatype: 'xsd:string', regex: 'x\ny' },
    }),
  );
  const pattern = host.getByLabel('Regular expression', { exact: true });
  await expect(pattern).toHaveValue('x\ny');
  const minimum = (await host.getByLabel('Minimum length', { exact: true }).boundingBox())!;
  expect((await pattern.boundingBox())!.height).toBeGreaterThan(minimum.height * 1.4);
  expect((await state(host)).isDirty).toBe(false);
  await host.evaluate((node) => ((node as Designer).readOnly = true));
  const literal = host.locator('.vc-readonly-rules code');
  await expect(literal).toBeVisible();
  // Drawn on two lines, as written, rather than run together.
  expect(await drawnText(literal)).toBe('x\ny');

  await host.evaluate((node) => ((node as Designer).readOnly = false));
  await pattern.fill('  ');
  await expect.poll(async () => (await rules(host))['regex']).toBe('  ');
  await host.getByRole('button', { name: 'Numeric', exact: true }).click();
  const dialog = host.locator('dialog.vc-confirm-dialog[open]');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep current type', exact: true }).click();
  await expect(pattern).toHaveValue('  ');
  await host.evaluate((node) => ((node as Designer).readOnly = true));
  await expect(host.getByText('Regular expression', { exact: true })).toBeVisible();
  expect(await literal.evaluate((node) => node.textContent)).toBe('  ');
  expect((await literal.boundingBox())!.width).toBeGreaterThan(0);
});

test('a rejected pattern is explained in Hungarian and editing it clears the error', async ({ page }) => {
  const host = await openDesigner(page);
  await host.getByLabel('Name', { exact: true }).fill('Code');
  await host.evaluate((node) => ((node as Designer).language = 'hu'));
  const pattern = host.locator('#vc-regex');
  await pattern.fill('(');
  await expect(pattern).toHaveAttribute('aria-invalid', 'true');
  await expect(pattern).toHaveAccessibleDescription('Adjon meg érvényes reguláris kifejezést.');
  expect(await state(host)).toEqual({ isDirty: true, canSave: false, artifact: null });
  await pattern.fill('[0-9]+');
  await expect.poll(async () => (await rules(host))['regex']).toBe('[0-9]+');
  await expect(host.locator('.validation-summary')).toHaveCount(0);
});
