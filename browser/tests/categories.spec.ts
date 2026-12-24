import { expect, Locator, Page, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { stubSearch } from './support';

/**
 * The Categories tab in the production bundle, against a host that keeps one value constraint's
 * categories. Every answer comes from the host, so the tab is judged by what it asks for and shows.
 */
const YAML = [
  'type: value-constraint',
  'id: "https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555"',
  'name: "Visit number"',
  'status: draft',
  'version: 0.0.1',
  'modelVersion: 1.7.0',
  'datatype: xsd:int',
  'minValue: 1',
  '',
].join('\n');

async function open(page: Page, { stored = true, supplied = true } = {}) {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  await page.goto('/');
  await page.evaluate(
    async ({ yaml, stored, supplied }) => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        config: object;
        loadArtifact: (source: object | string) => void;
      };
      const names = ['Cardiology', 'Cardiology / Imaging', 'Oncology', 'Oncology / Trials'];
      const state = { has: new Set(['Cardiology']), calls: [] as string[][], failNext: '' };
      (window as unknown as { categories: typeof state }).categories = state;
      const answer = () => ({
        attached: names
          .filter((name) => state.has.has(name))
          .map((name) => ({ id: name, label: name, removable: true })),
        available: names.filter((name) => !state.has.has(name)).map((name) => ({ id: name, label: name })),
        editable: true,
      });
      const change = (what: 'add' | 'delete') => async (artifact: string, category: string) => {
        state.calls.push([what, artifact, category]);
        if (state.failNext) {
          const message = state.failNext;
          state.failNext = '';
          throw new Error(message);
        }
        state.has[what](category);
        return answer();
      };
      const categorySource = { load: async () => answer(), add: change('add'), remove: change('delete') };
      el.config = { terminologyBaseUrl: '/', ...(supplied ? { categorySource } : {}) };
      document.body.appendChild(el);
      if (stored) el.loadArtifact(yaml);
    },
    { yaml: YAML, stored, supplied },
  );
  return page.locator('cedar-embeddable-value-constraint-designer');
}

/** Whether the pointer reaches the middle of an option without scrolling, so a card that clips the list fails. */
const reached = (option: Locator) =>
  option.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const root = element.getRootNode() as ShadowRoot;
    return root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === element;
  });

async function expectNoViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .include('cedar-embeddable-value-constraint-designer')
    .analyze();
  expect(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(', ')}`)).toEqual([]);
}

test('adds a category from the keyboard and removes it, without editing the value constraint', async ({ page }) => {
  const host = await open(page);
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  const panel = host.locator('cevcd-category-panel');
  const items = panel.getByRole('listitem');
  await expect(items).toHaveText(['Cardiology']);
  await expectNoViolations(page);
  const search = panel.getByRole('combobox', { name: 'Add a category', exact: true });
  await search.fill('onc');
  await expect(panel.getByRole('option')).toHaveText(['Oncology', 'Oncology / Trials']);
  await expectNoViolations(page);
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(items).toHaveText(['Cardiology', 'Oncology / Trials']);
  await expect(panel.locator('.said')).toHaveText('Category “Oncology / Trials” added.');
  await expect(search).toBeFocused();
  const remove = panel.getByRole('button', { name: 'Remove category Oncology / Trials', exact: true });
  await remove.focus();
  await remove.press('Enter');
  await expect(items).toHaveText(['Cardiology']);
  await expect(search).toBeFocused();
  const id = 'https://repo.metadatacenter.org/value-constraints/55555555-5555-4555-8555-555555555555';
  const calls = await page.evaluate(
    () => (window as unknown as { categories: { calls: string[][] } }).categories.calls,
  );
  expect(calls).toEqual([
    ['add', id, 'Oncology / Trials'],
    ['delete', id, 'Oncology / Trials'],
  ]);
  expect(await host.evaluate((element) => (element as unknown as { isDirty: boolean }).isDirty)).toBe(false);
});

test('the open results are drawn whole past the end of the tab', async ({ page }) => {
  const host = await open(page);
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  const panel = host.locator('cevcd-category-panel');
  await panel.getByRole('combobox').fill('o');
  expect(await reached(panel.getByRole('option').last())).toBe(true);
});

test('a refused change shows its reason and Retry reads the categories again', async ({ page }) => {
  const host = await open(page);
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  const panel = host.locator('cevcd-category-panel');
  await page.evaluate(() => {
    (window as unknown as { categories: { failNext: string } }).categories.failNext = 'You may no longer use this.';
  });
  await panel.getByRole('combobox').fill('oncology');
  await panel.getByRole('option').first().click();
  await expect(panel.getByRole('alert')).toHaveText('You may no longer use this.');
  await expect(panel.getByRole('combobox')).toBeDisabled();
  await expectNoViolations(page);
  await panel.getByRole('button', { name: 'Retry', exact: true }).click();
  await expect(panel.getByRole('alert')).toHaveCount(0);
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology']);
});

test('an unsaved draft asks for a save, and a host without categories shows no tab', async ({ page }) => {
  let host = await open(page, { stored: false });
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  await expect(host.locator('cevcd-category-panel')).toHaveText('Save before adding categories.');
  host = await open(page, { supplied: false });
  await expect(host.getByRole('tab').last()).toHaveText('Version');
  await expect(host.getByRole('tab', { name: 'Categories', exact: true })).toHaveCount(0);
});

test('the tab fits a 375px page', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  const host = await open(page);
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  await host.getByRole('combobox', { name: 'Add a category', exact: true }).fill('o');
  await expect(host.getByRole('option').first()).toBeVisible();
  expect(await host.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
});

test('announces when attaching a subcategory replaces an attached ancestor', async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: {} }));
  await page.goto('/');
  await page.evaluate(async (yaml) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: object;
      loadArtifact: (source: object | string) => void;
    };
    let attached = [{ id: 'Cardiology', label: 'Cardiology', removable: true }];
    const categorySource = {
      load: async () => ({
        attached,
        available: [{ id: 'Cardiology / Imaging', label: 'Cardiology / Imaging' }],
        editable: true,
      }),
      add: async () => {
        attached = [{ id: 'Cardiology / Imaging', label: 'Cardiology / Imaging', removable: true }];
        return { attached, available: [], editable: true };
      },
      remove: async () => ({ attached: [], available: [], editable: true }),
    };
    el.config = { terminologyBaseUrl: '/', categorySource };
    document.body.appendChild(el);
    el.loadArtifact(yaml);
  }, YAML);
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await host.getByRole('tab', { name: 'Categories', exact: true }).click();
  const panel = host.locator('cevcd-category-panel');
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology']);
  const search = panel.getByRole('combobox', { name: 'Add a category', exact: true });
  await search.fill('imaging');
  await search.press('ArrowDown');
  await search.press('Enter');
  await expect(panel.getByRole('listitem')).toHaveText(['Cardiology / Imaging']);
  await expect(panel.locator('.said')).toHaveText('Replaced “Cardiology” with “Cardiology / Imaging”.');
});
