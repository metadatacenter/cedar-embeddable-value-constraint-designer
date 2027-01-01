import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';
import assert from 'node:assert/strict';
import { surfaceCases, checkSurface } from './surface-contracts.generated.mjs';
import {
  branchHit,
  classHit,
  ontologyHit,
  openPicker,
  results,
  search,
  source,
  stubHierarchy,
  stubSearch,
} from './support';

// The registry's surfaces, each opened from fixtures and walked against the shared scale.
const registry = JSON.parse(readFileSync(new URL('../../.ui-surfaces.json', import.meta.url), 'utf8'));

const MELANOMA = {
  sources: [
    source('NCIT', { name: 'National Cancer Institute Thesaurus', versionCount: 3, declaredVersion: '26.07d' }),
    source('DOID', { name: 'Human Disease Ontology', versionCount: 15, declaredVersion: '2026-06-30' }),
    source('MELO', { name: 'Melanoma Ontology' }),
    source('GONE', { served: 'unavailable', reason: 'sourceUnknown' }),
  ],
  results: {
    class: results(
      [
        classHit('NCIT', 'Melanoma', { descendantCount: 321, under: 'Melanocytic Neoplasm' }),
        classHit('DOID', 'melanoma', {
          descendantCount: 31,
          definition:
            'A cell type cancer that has_material_basis_in abnormally proliferating cells derived from melanocytes.',
        }),
      ],
      { totalCount: 5439, distinctLabelCount: 2552 },
    ),
    branch: results([
      branchHit('NCIT', 'Melanoma', 'Melanocytic Neoplasm', 321),
      branchHit('DOID', 'melanoma', 'skin cancer', 31),
    ]),
    ontology: results([ontologyHit('MELO', 12, true), ontologyHit('NCIT', 950, false)]),
  },
};

async function searched(page: Page): Promise<void> {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
}

const picker = (page: Page) => page.locator('cedar-embeddable-term-picker');

// Hold the second page of children so the real component stays in its disabled loading state.
// Returning the response lets the state test prove that normal appearance comes back afterwards.
async function propertyDetail(page: Page): Promise<() => Promise<void>> {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  const property = {
    iri: 'urn:related',
    kind: 'object',
    label: 'related to',
    obsolete: false,
    parents: [],
    literals: [],
  };
  const selected = { sourceAcronym: 'RO', versionId: 'ro-v2', property };
  await page.route('**/properties/search', (route) =>
    route.fulfill({
      json: {
        totalCount: 1,
        request: { limit: 25, offset: 0 },
        currentOffset: 0,
        items:
          (route.request().postDataJSON().offset ?? 0) > 0
            ? []
            : [{ ...selected, property: { ...property, hasChildren: true } }],
      },
    }),
  );
  await page.route('**/properties/versions?*', (route) =>
    route.fulfill({ json: [{ id: 'ro-v2', declaredVersion: '2', propertiesAvailable: true }] }),
  );
  let pending: Route | undefined;
  await page.route('**/properties/hierarchy?*', (route) => {
    if (Number(new URL(route.request().url()).searchParams.get('offset')) > 0) {
      pending = route;
      return;
    }
    return route.fulfill({
      json: {
        selected,
        ancestors: [],
        currentOffset: 0,
        children: Array.from({ length: 50 }, (_, i) => ({
          ...property,
          iri: `urn:child:${i}`,
          label: `Child ${i}`,
          hasChildren: false,
        })),
      },
    });
  });
  await openPicker(page);
  await picker(page).evaluate((node) => {
    (node as HTMLElement & { termTypes: string[] }).termTypes = ['property'];
  });
  // The startup query uses the same fixture rows. Open the row only after the new
  // query has answered, so its response cannot replace the detail being inspected.
  await search(page, 'related');
  await picker(page)
    .getByRole('button', { name: /related to.*in 1 ontology/ })
    .click();
  await picker(page).getByRole('button', { name: 'related to in RO' }).click();
  await expect(picker(page).locator('cetp-property-detail .use')).toBeEnabled();
  return async () => {
    await expect.poll(() => !!pending).toBe(true);
    await pending!.fulfill({ json: { selected, ancestors: [], children: [], currentOffset: 50 } });
  };
}

/** The value constraint designer with a text constraint loaded, for authoring or for reading. */
async function designer(page: Page, readOnly: boolean): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (readOnly) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      loadArtifact: (source: object) => void;
      readOnly: boolean;
    };
    document.body.appendChild(el);
    el.loadArtifact({
      '@id': 'https://repo.metadatacenter.org/value-constraints/1',
      '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
      'schema:schemaVersion': '1.7.0',
      'schema:name': 'Specimen code',
      'schema:description': 'Starts with SP-',
      'pav:version': '0.0.1',
      'bibo:status': 'bibo:draft',
      _valueConstraints: { datatype: 'xsd:string', minLength: 6, maxLength: 12 },
    });
    el.readOnly = readOnly;
  }, readOnly);
}

const scenarios: Record<string, (page: Page) => Promise<void>> = {
  'property-loading': async (page) => {
    await propertyDetail(page);
    await picker(page).locator('cetp-property-detail .more button').click();
    await expect(picker(page).locator('cetp-property-detail .use')).toBeDisabled();
  },
  terms: async (page) => {
    await searched(page);
    await expect(picker(page).locator('.rowhead').first()).toBeVisible();
  },
  branches: async (page) => {
    await searched(page);
    await picker(page).locator('.tab').nth(1).click();
    await expect(picker(page).locator('.rowhead').first()).toBeVisible();
  },
  ontologies: async (page) => {
    await searched(page);
    await picker(page).locator('.tab').nth(2).click();
    await expect(picker(page).locator('.row.oneline').first()).toBeVisible();
  },
  'ontology-filter': async (page) => {
    await searched(page);
    await picker(page).locator('.filter-chip > button').first().click();
    await expect(picker(page).locator('.filter-popover .candidate').first()).toBeVisible();
  },
  'term-detail': async (page) => {
    await stubHierarchy(page, (query) => ({
      sourceAcronym: query.get('source_acronym'),
      termIri: query.get('term_iri'),
      termLabel: 'Melanoma',
      path: [{ termIri: 'http://ncit.example/parent', termLabel: 'Melanocytic Neoplasm' }],
      totalCount: 0,
      descendantCount: 321,
    }));
    await searched(page);
    await picker(page).locator('.rowhead').first().click();
    await picker(page).locator('.child').first().click();
    await expect(picker(page).locator('.tree .node').first()).toBeVisible();
  },
  'constraint-table': async (page) => {
    await stubSearch(page, () => MELANOMA);
    await stubHierarchy(page, () => null);
    await openPicker(page);
    await picker(page).evaluate((node) => {
      const element = node as HTMLElement & { selectionMode: string; constraintSet: object };
      element.selectionMode = 'constraints';
      element.constraintSet = {
        constraints: [
          {
            sourceType: 'ontology',
            ontologyId: 'DOID',
            ontologyName: 'Disease Ontology',
            uri: 'urn:doid',
            version: { id: 'sha256:original', declaredVersion: '2026-06' },
          },
        ],
        actions: [],
      };
    });
    await expect(picker(page).locator('.constraint-table tbody tr:not(.constraint-details)').first()).toBeVisible();
  },
  'vc-designer': async (page) => {
    await designer(page, false);
    await expect(page.getByLabel('Minimum length')).toHaveValue('6');
  },
  'vc-designer-read-only': async (page) => {
    await designer(page, true);
    await expect(page.locator('cedar-embeddable-value-constraint-designer .vc-readonly-rules')).toBeVisible();
  },
  'vc-validation': async (page) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        loadArtifact: (source: object) => void;
      };
      document.body.appendChild(el);
      el.loadArtifact({
        '@id': 'https://repo.metadatacenter.org/value-constraints/1',
        '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
        'schema:schemaVersion': '1.7.0',
        'schema:name': 'Specimen code',
        'schema:description': '',
        'pav:version': '0.0.1',
        'bibo:status': 'bibo:draft',
        _valueConstraints: { datatype: 'xsd:string' },
      });
    });
    const host = page.locator('cedar-embeddable-value-constraint-designer');
    const name = host.getByLabel('Name', { exact: true });
    // Before the loaded draft renders, clearing the still-empty input fires no input event.
    await expect(name).toHaveValue('Specimen code');
    await name.fill('');
    await name.blur();
    await host.locator('.validation-summary').waitFor();
  },
  'vc-warning': async (page) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        loadArtifact: (source: object) => void;
        validationFindings: { location: string; message: string; severity: 'warning' }[];
      };
      document.body.appendChild(el);
      el.loadArtifact({
        '@id': 'https://repo.metadatacenter.org/value-constraints/1',
        '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
        'schema:schemaVersion': '1.7.0',
        'schema:name': 'Specimen code',
        'schema:description': '',
        'pav:version': '0.0.1',
        'bibo:status': 'bibo:draft',
        _valueConstraints: { datatype: 'xsd:string', minLength: 2 },
      });
      el.validationFindings = [
        { location: '/_valueConstraints/minLength', message: 'Short codes are discouraged.', severity: 'warning' },
      ];
    });
    await page.locator('cedar-embeddable-value-constraint-designer .validation-summary--warning').waitFor();
  },
  'vc-switch-datatype': async (page) => {
    await page.goto('/');
    await page.evaluate(async () => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        loadArtifact: (source: object) => void;
      };
      document.body.appendChild(el);
      el.loadArtifact({
        '@id': 'https://repo.metadatacenter.org/value-constraints/1',
        '@type': 'https://schema.metadatacenter.org/core/ValueConstraint',
        'schema:schemaVersion': '1.7.0',
        'schema:name': 'Specimen code',
        'schema:description': 'Starts with SP-',
        'pav:version': '0.0.1',
        'bibo:status': 'bibo:draft',
        _valueConstraints: { datatype: 'xsd:string', minLength: 6 },
      });
    });
    const host = page.locator('cedar-embeddable-value-constraint-designer');
    await host.getByRole('button', { name: 'Numeric', exact: true }).click();
    await host.locator('dialog.vc-confirm-dialog[open]').waitFor();
  },
  'vc-reference-dialog': async (page) => {
    await stubSearch(page, () => MELANOMA);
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
    await host
      .getByRole('button', { name: /Reference value constraint/i })
      .first()
      .click();
    await host.locator('dialog.vc-reference-dialog[open]').waitFor();
  },
  'vc-term-dialog': async (page) => {
    await stubSearch(page, () => MELANOMA);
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
    await host.locator('details.vc-exclude > summary').click();
    await host.getByRole('button', { name: /Choose excluded terms/i }).click();
    await host.locator('dialog.vc-term-dialog[open]').waitFor();
  },
  'vc-discard-question': async (page) => {
    await scenarios['vc-term-dialog'](page);
    const dialog = page.locator('cedar-embeddable-value-constraint-designer dialog.vc-term-dialog');
    await dialog.locator('cetp-term-picker').evaluate((picker) => picker.setAttribute('cetp-pending', ''));
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  },
};

test('host-derived tints preserve colors and keep selection, matches, hover and panels independent', async ({
  page,
}) => {
  await scenarios['term-detail'](page);
  const selected = picker(page).locator('.tree .node.picked > .term');
  for (const [primary, expected] of [
    ['#0f7686', [226, 239, 240, 255]],
    ['#501478', [234, 227, 239, 255]],
    ['#1d4ed8', [228, 234, 250, 255]],
  ] as const) {
    await picker(page).evaluate(
      (element, primary) => (element as HTMLElement).style.setProperty('--cetp-color-primary', primary),
      primary,
    );
    expect(
      await selected.evaluate((element) => {
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d')!;
        context.fillStyle = getComputedStyle(element).backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data];
      }),
    ).toEqual(expected);
  }
  const distinguishRoles = () =>
    picker(page).evaluate((element) => {
      const style = (element as HTMLElement).style;
      style.setProperty('--_cetp-selection-surface', 'rgb(1, 2, 3)');
      style.setProperty('--_cetp-search-match-surface', 'rgb(4, 5, 6)');
      style.setProperty('--_cetp-action-hover-surface', 'rgb(7, 8, 9)');
      style.setProperty('--_cetp-release-panel-surface', 'rgb(10, 11, 12)');
    });
  await distinguishRoles();
  await expect(selected).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  const ancestor = picker(page).locator('.tree .node:not(.picked) > button.term').first();
  await ancestor.hover();
  await expect(ancestor).toHaveCSS('background-color', 'rgb(7, 8, 9)');
  await picker(page).locator('.tab').nth(2).click();
  await expect(picker(page).locator('.row.oneline mark').first()).toHaveCSS('background-color', 'rgb(4, 5, 6)');

  await propertyDetail(page);
  await distinguishRoles();
  await expect(picker(page).locator('cetp-property-detail .self .term')).toHaveCSS('background-color', 'rgb(1, 2, 3)');
  await picker(page).locator('cetp-property-detail .release-toggle').click();
  await expect(picker(page).locator('cetp-property-detail .releases')).toHaveCSS('background-color', 'rgb(10, 11, 12)');
});

for (const { surface, state, width, title } of surfaceCases(registry, scenarios))
  test(title, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await scenarios[surface.scenario](page);
    await checkSurface(page, surface, state, expect, testInfo);
  });

for (const width of [1440, 375])
  test(`property actions recover their enabled appearance after loading / ${width}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const finishLoading = await propertyDetail(page);
    const action = picker(page).locator('cetp-property-detail .use');
    await expect(action).toHaveCSS('opacity', '1');
    await testInfo.attach('enabled property action', {
      body: await picker(page).screenshot(),
      contentType: 'image/png',
    });
    await picker(page).locator('cetp-property-detail .more button').click();
    const surface = registry.surfaces.find((entry: { id: string }) => entry.id === 'cetp.property-loading');
    await checkSurface(page, surface, 'open', expect, testInfo);
    await testInfo.attach('disabled property action', {
      body: await picker(page).screenshot(),
      contentType: 'image/png',
    });
    // A local override must be caught even though the token itself still has the right value.
    await action.evaluate((element) => {
      element.style.opacity = '0.4';
    });
    await assert.rejects(() => checkSurface(page, surface, 'open', expect, testInfo), /opacity must use/);
    await action.evaluate((element) => {
      element.style.removeProperty('opacity');
    });
    await finishLoading();
    await expect(action).toBeEnabled();
    await expect(action).toHaveCSS('opacity', '1');
    await expect(picker(page).locator('cetp-property-detail .more')).toHaveCount(0);
  });

test('compact text contract rejects local line-height drift inside the picker shadow root', async ({
  page,
}, testInfo) => {
  await scenarios['constraint-table'](page);
  const surface = registry.surfaces.find((entry: { id: string }) => entry.id === 'cetp.constraint-cell');
  await checkSurface(page, surface, 'open', expect, testInfo);
  const cell = page.locator(surface.selector);
  await cell.evaluate((element) => {
    (element as HTMLElement).style.lineHeight = '22px';
  });
  await assert.rejects(() => checkSurface(page, surface, 'open', expect, testInfo), /line-height must use/);
});

for (const scenario of ['ontologies', 'term-detail']) {
  test(`scoped tint roles follow the host primary inside the ${scenario} shadow tree`, async ({ page }, testInfo) => {
    await scenarios[scenario](page);
    const surface = registry.surfaces.find((entry: { scenario: string }) => entry.scenario === scenario);
    await picker(page).evaluate((element) => {
      (element as HTMLElement).style.setProperty('--cetp-color-primary', '#65258e');
    });
    await checkSurface(
      page,
      { ...surface, selector: 'cedar-embeddable-term-picker .picker' },
      'open',
      expect,
      testInfo,
    );
  });
}
