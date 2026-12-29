import { expect, test, type Locator, type Page } from '@playwright/test';
import { classHit, results, source, stubSearch } from './support';

/**
 * What the embedding page passes down: the shared tokens it sets on an ancestor, and nothing else.
 *
 * A component that declares the tokens on its own host element hides the page's values, and one that
 * sizes itself in `rem` takes the page's root font size without either of them meaning it.
 */

type Designer = HTMLElement & {
  config: { terminologyBaseUrl: string };
  readOnly: boolean;
  newArtifact: (family?: string) => void;
};

const THEME = `:root {
  --cedar-color-primary: rgb(80, 20, 120);
  --cedar-surface-raised: rgb(255, 250, 240);
  --cedar-control-border-default: rgb(90, 60, 30);
  --cedar-status-error-text: rgb(150, 0, 90);
  --cedar-text-muted: rgb(70, 70, 110);
}`;

async function openDesigner(page: Page, family: string, css = ''): Promise<Locator> {
  await stubSearch(page, () => ({
    sources: [source('DOID')],
    results: { class: results([classHit('DOID', 'melanoma')]) },
  }));
  await page.goto('/');
  if (css) await page.addStyleTag({ content: css });
  await page.evaluate(async (family) => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as Designer;
    el.config = { terminologyBaseUrl: '/' };
    document.body.replaceChildren(el);
    el.newArtifact(family);
  }, family);
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toBeVisible();
  return host;
}

test('shared tokens an ancestor sets reach the designer', async ({ page }) => {
  const host = await openDesigner(page, 'text', THEME);
  await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toHaveCSS('color', 'rgb(80, 20, 120)');
  await expect(host.locator('.vc-editor')).toHaveCSS('background-color', 'rgb(255, 250, 240)');
  await expect(host.getByLabel('Minimum length')).toHaveCSS('border-top-color', 'rgb(90, 60, 30)');
  const name = host.getByLabel('Name', { exact: true });
  await name.fill('Specimen');
  await name.fill('');
  await name.blur();
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveCSS('border-bottom-color', 'rgb(150, 0, 90)');
  // The error override of the documented control API still outranks the shared role.
  await host.evaluate((node) => (node as HTMLElement).style.setProperty('--cedar-control-error', 'rgb(1, 2, 3)'));
  await expect(name).toHaveCSS('border-bottom-color', 'rgb(1, 2, 3)');
});

test('the same tokens reach the term picker the designer embeds, and a picker of its own', async ({ page }) => {
  const host = await openDesigner(page, 'iri', THEME);
  const check = async (picker: Locator) => {
    const input = picker.locator('.search input');
    await expect(input).toHaveCSS('border-top-color', 'rgb(90, 60, 30)');
    await expect(picker.locator('.picker')).toHaveCSS('background-color', 'rgb(255, 250, 240)');
    await input.focus();
    await expect(input).toHaveCSS('outline-color', 'rgb(80, 20, 120)');
  };
  await check(host);
  await page.evaluate(() => document.body.replaceChildren(document.createElement('cedar-embeddable-term-picker')));
  await check(page.locator('cedar-embeddable-term-picker'));
});

test('a page that sets no token gets the compiled ones', async ({ page }) => {
  const host = await openDesigner(page, 'text');
  await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toHaveCSS('color', 'rgb(15, 118, 134)');
  await expect(host).toHaveCSS('font-size', '14px');
  await expect(host.locator('.vc-editor')).toHaveCSS('border-top-color', 'rgb(215, 224, 223)');
});

test("the designer's size does not follow the page's root font size", async ({ page }) => {
  const measure = async (family: string) => {
    const host = await openDesigner(page, family);
    const sizes = () =>
      host.evaluate((node) =>
        [...node.shadowRoot!.querySelectorAll('.vc-shell, .vc-shell *')]
          .map((element) => element.getBoundingClientRect())
          .map(({ x, y, width, height }) => [x, y, width, height].map(Math.round).join(' ')),
      );
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const before = await sizes();
    await page.addStyleTag({ content: 'html { font-size: 62.5%; }' });
    expect(await sizes()).toEqual(before);
  };
  await page.setViewportSize({ width: 1400, height: 900 });
  for (const family of ['text', 'temporal', 'duration']) await measure(family);
});

test('checkboxes, icons and motion follow the shared contracts at the root', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const host = await openDesigner(page, 'iri', THEME);
  const probe = await host.evaluate((node) => {
    const shell = node.shadowRoot!.querySelector('.vc-shell')!;
    shell.insertAdjacentHTML(
      'beforeend',
      '<div id="probe"><input type="checkbox"><textarea></textarea><strong>x</strong><svg data-cedar-icon></svg></div>',
    );
    const style = (selector: string) => getComputedStyle(node.shadowRoot!.querySelector(`#probe ${selector}`)!);
    return {
      accent: style('input').accentColor,
      resize: style('textarea').resize,
      weight: style('strong').fontWeight,
      icon: style('svg').color,
      transition: getComputedStyle(node.shadowRoot!.querySelector('.vc-input')!).transitionDuration,
    };
  });
  expect(probe).toEqual({
    accent: 'rgb(80, 20, 120)',
    resize: 'none',
    weight: '500',
    icon: 'rgb(80, 20, 120)',
    transition: expect.stringMatching(/^(1e-05s|0\.00001s)$/),
  });
});

test('designer buttons take the shared hover fill, and a filled one keeps an inverse icon', async ({ page }) => {
  const host = await openDesigner(page, 'text');
  const other = host.getByRole('button', { name: 'Numeric', exact: true });
  await expect(other).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await other.hover();
  await expect(other).toHaveCSS('background-color', 'rgb(228, 241, 241)');
  const active = host.locator('.vc-family-btn.active');
  await expect(active).toHaveCSS('background-color', 'rgb(15, 118, 134)');
  expect(
    await active.evaluate((button) => getComputedStyle(button).getPropertyValue('--cedar-icon-color').trim()),
  ).toMatch(/^#fff(fff)?$/);
  await active.hover();
  await expect(active).toHaveCSS('background-color', 'rgb(11, 99, 115)');
});
