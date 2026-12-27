import { test, expect } from '@playwright/test';
import { stubSearch, results, search } from './support';

test('property-only table enforces the maximum and browses parents at the selected ontology version', async ({
  page,
}) => {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  const parent = {
    iri: 'urn:related',
    kind: 'object',
    label: 'related to',
    obsolete: false,
    parents: [],
    literals: [],
  };
  const child = {
    iri: 'urn:part',
    kind: 'object',
    label: 'part of',
    obsolete: false,
    parents: ['urn:related'],
    literals: [],
  };
  await page.route('**/properties/search', (route) =>
    route.fulfill({
      json: {
        totalCount: 1,
        request: { limit: 25, offset: 0 },
        currentOffset: 0,
        items:
          (route.request().postDataJSON().offset ?? 0) > 0
            ? []
            : [
                {
                  sourceAcronym: 'RO',
                  versionId: 'ro-v2',
                  property: { ...child, hasChildren: false },
                },
              ],
      },
    }),
  );
  await page.route('**/properties/versions?*', (route) =>
    route.fulfill({
      json: [
        { id: 'ro-v2', declaredVersion: '2', propertiesAvailable: true },
        { id: 'ro-v1', declaredVersion: '1', propertiesAvailable: true },
      ],
    }),
  );
  const seen: string[] = [];
  await page.route('**/properties/hierarchy?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    seen.push(query.get('version_id')!);
    const isParent = query.get('property_iri') === parent.iri;
    return route.fulfill({
      json: {
        selected: { sourceAcronym: 'RO', versionId: query.get('version_id'), property: isParent ? parent : child },
        ancestors: isParent ? [] : [parent],
        children: isParent ? [{ ...child, hasChildren: false }] : [],
        currentOffset: 0,
      },
    });
  });
  await page.goto('/');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await page.locator('cedar-embeddable-term-picker').evaluate((node) => {
    const picker = node as HTMLElement & { termTypes: string[]; maximumTerms: number };
    picker.termTypes = ['property'];
    picker.maximumTerms = 1;
    picker.addEventListener('constraintsSelected', (event) => {
      (window as unknown as { saved: unknown }).saved = (event as CustomEvent).detail;
    });
  });
  const picker = page.locator('cedar-embeddable-term-picker');
  await expect(picker.getByRole('tab')).toHaveCount(1);
  // The startup query uses the same fixture rows. Open the row only after the new
  // query has answered, so its response cannot replace the detail being inspected.
  await search(page, 'part');
  await picker.getByRole('button', { name: /part of.*in 1 ontology/ }).click();
  await picker.getByRole('button', { name: 'part of in RO' }).click();
  await expect(picker.getByRole('treeitem', { name: 'related to', exact: true })).toBeVisible();
  const details = picker.locator('cetp-property-detail');
  const detailBox = (await details.boundingBox())!;
  const sourceBox = (await picker.locator('.child.pick', { hasText: 'RO' }).boundingBox())!;
  expect(Math.abs(detailBox.width - sourceBox.width)).toBeLessThan(2);
  const releaseBox = (await details.locator('.release-toolbar').boundingBox())!;
  const treeBox = (await details.locator('.tree').boundingBox())!;
  expect(Math.abs(releaseBox.x - treeBox.x)).toBeLessThan(2);
  // The release the property was read at, named as the panel names it, then by its hash.
  await expect(details.locator('.release-toolbar > span')).toContainText('2');
  await picker.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(picker.locator('.constraint-table tbody tr:not(.constraint-details)')).toHaveCount(1);
  // The same property again is no reason to remove the one there.
  await picker.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(picker.getByRole('alert')).toHaveText('This selection is already in the table.');
  await picker.getByRole('treeitem', { name: 'related to', exact: true }).click();
  await picker.getByRole('button', { name: 'Select', exact: true }).click();
  await expect(picker.getByRole('alert')).toContainText('You can select at most 1 property.');
  await picker.getByRole('button', { name: 'Remove property 1', exact: true }).click();
  await expect(picker.getByRole('group', { name: 'Property ontology releases' })).toHaveCount(0);
  // Named by the count it shows, then by what the count is of.
  await picker.getByRole('button', { name: 'of 2 property ontology releases', exact: true }).click();
  await expect(picker.getByRole('group', { name: 'Property ontology releases' }).getByRole('button')).toHaveCount(2);
  await picker.getByRole('button', { name: '1 ro-v1', exact: true }).click();
  await picker.getByRole('button', { name: 'Select', exact: true }).click();
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  expect(await page.evaluate(() => (window as unknown as { saved: unknown }).saved)).toMatchObject({
    constraints: [
      { sourceType: 'ontology-property', sourceId: 'urn:related', version: { id: 'ro-v1', declaredVersion: '1' } },
    ],
  });
  expect(seen).toContain('ro-v1');
  await page.screenshot({ path: '/tmp/cetp-property-table.png', fullPage: true });
});
