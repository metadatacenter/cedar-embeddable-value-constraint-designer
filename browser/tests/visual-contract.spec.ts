import { expect, test } from '@playwright/test';
import { openPicker, stubSearch, results, classHit, source, search, useHostFontsBuild } from './support';

/*
 * The host-fonts build on a host that registers the CEDAR faces is held to the default build's
 * baselines. The two differ only in who registers the same faces, so they must not differ by a pixel.
 */
const cases = [1280, 375].flatMap((width) => [false, true].map((hostFonts) => ({ width, hostFonts })));

for (const { width, hostFonts } of cases) {
  const variant = hostFonts ? ' from the host-fonts build' : '';
  test(`CEE visual contract and readable search at ${width}px${variant}`, async ({ page }, testInfo) => {
    if (hostFonts) {
      await useHostFontsBuild(page, { hostFaces: true });
    }
    await page.setViewportSize({ width, height: 900 });
    await stubSearch(page, () => ({
      sources: [source('TEST')],
      results: { class: results([classHit('TEST', 'Example term')]) },
    }));
    await openPicker(page);
    const picker = page.locator('cedar-embeddable-term-picker');
    const surface = picker.locator('.picker');
    await expect(surface).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(surface).toHaveCSS('background-image', 'none');
    await expect(surface).toHaveCSS('border-radius', '0px');
    await expect(surface).toHaveCSS('box-shadow', 'none');
    const input = picker.locator('.search input');
    await expect(input).toHaveCSS('min-height', '36px');
    await expect(input).toHaveCSS('border-radius', '4px');
    await expect(input).toHaveCSS('font-size', '14px');
    await expect(picker.locator('.label').first()).toHaveCSS('text-transform', 'none');
    await search(page, 'example');
    await expect(picker.getByText('Example term', { exact: true }).first()).toBeVisible();
    const box = await picker.boundingBox();
    for (const tab of await picker.locator('.tab').all()) {
      const tabBox = await tab.boundingBox();
      expect(tabBox!.x + tabBox!.width).toBeLessThanOrEqual(box!.x + box!.width);
    }
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    if (process.env.CETP_VISUAL && testInfo.project.use.browserName === 'chromium') {
      await expect(picker).toHaveScreenshot(`picker-${width}.png`, {
        animations: 'disabled',
        maxDiffPixels: 0,
        threshold: 0.02,
      });
    }
    await testInfo.attach('picker appearance', { body: await picker.screenshot(), contentType: 'image/png' });
  });
}

for (const { width, hostFonts } of cases) {
  const variant = hostFonts ? ' from the host-fonts build' : '';
  test(`Standalone designer draft at ${width}px${variant}`, async ({ page }, testInfo) => {
    if (hostFonts) await useHostFontsBuild(page, { hostFaces: true });
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.evaluate(async () => {
      const tag = 'cedar-embeddable-value-constraint-designer';
      await customElements.whenDefined(tag);
      const designer = document.createElement(tag) as HTMLElement & { newArtifact(family: string): void };
      document.body.replaceChildren(designer);
      designer.newArtifact('text');
    });
    const host = page.locator('cedar-embeddable-value-constraint-designer');
    await host.getByLabel('Name', { exact: true }).fill('Participant code');
    const minimum = host.getByLabel('Minimum length');
    const maximum = host.getByLabel('Maximum length');
    await minimum.fill('4');
    await maximum.fill('12');
    await maximum.blur();
    await expect(host.getByRole('dialog')).toHaveCount(0);
    await expect(host.getByRole('tab', { name: 'Constraint', exact: true })).toHaveAttribute('aria-selected', 'true');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const control of [minimum, maximum, ...(await host.getByRole('tab').all())]) {
      await expect(control).toBeInViewport();
      const box = await control.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    if (process.env.CETP_VISUAL && testInfo.project.use.browserName === 'chromium') {
      await expect(host).toHaveScreenshot(`designer-${width}.png`, {
        animations: 'disabled',
        maxDiffPixels: 0,
        threshold: 0.02,
      });
    }
    // A malformed bound must block saving until repaired, with no stale error afterwards.
    const canSave = () => host.evaluate((node) => (node as HTMLElement & { canSave: boolean }).canSave);
    await expect.poll(canSave).toBe(true);
    await maximum.fill('2');
    await maximum.press('Tab');
    await expect.poll(canSave).toBe(false);
    await maximum.fill('12');
    await maximum.press('Tab');
    await expect.poll(canSave).toBe(true);
    await expect(host.getByRole('dialog')).toHaveCount(0);
    await expect(host.locator('.ced-field-error:visible')).toHaveCount(0);
  });
}
