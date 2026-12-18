import { expect, test, type Page } from '@playwright/test';
import { classHit, openPicker, results, search, source, stubSearch, useHostFontsBuild } from './support';

/**
 * What the picker leaves to the page that embeds it.
 *
 * The page is the host's: its errors, and whether a second copy of the bundle on it can take the
 * element over. These hold the picker to touching neither.
 */

test("an error on the host page stays the host's, uncancelled", async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  await openPicker(page);
  const cancelled = await page.evaluate(() => {
    const error = new ErrorEvent('error', { error: new Error('the host failed'), cancelable: true });
    window.dispatchEvent(error);
    const promise = Promise.reject(new Error('the host was refused'));
    promise.catch(() => undefined);
    const rejection = new PromiseRejectionEvent('unhandledrejection', {
      promise,
      reason: new Error('the host was refused'),
      cancelable: true,
    });
    window.dispatchEvent(rejection);
    return { error: error.defaultPrevented, rejection: rejection.defaultPrevented };
  });
  expect(cancelled).toEqual({ error: false, rejection: false });
});

test('a second copy of the bundle leaves the picker to the first, and says so', async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  const warnings: string[] = [];
  const failures: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
    if (message.type() === 'error') failures.push(message.text());
  });
  page.on('pageerror', (error) => failures.push(error.message));
  await openPicker(page);
  await page.addScriptTag({ url: '/main.js?second-copy', type: 'module' });
  await expect
    .poll(() => warnings)
    .toContain('<cedar-embeddable-term-picker> is already defined; this bundle is not the one serving it.');
  // The first copy still serves the element.
  await search(page, 'melanoma');
  expect(failures).toEqual([]);
});

/**
 * A host page that refuses inline styles and every source it does not name.
 *
 * The picker's styles are `<style>` elements in its shadow root, and its fonts are `@font-face`
 * rules in the document's head whose faces are `data:` URLs. Under such a policy the page admits
 * the styles only with the nonce it names, which Angular reads from an `ngCspNonce` attribute in the
 * body. The search field's clear button is a `data:` image, which the policy has to admit too.
 */
async function strictHost(page: Page, nonce: string | null): Promise<string[]> {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'nonce-cetp-test'",
    'font-src data:',
    'img-src data:',
    "connect-src 'self'",
  ].join('; ');
  const attribute = nonce === null ? '' : ` ngCspNonce="${nonce}"`;
  await page.route('**/strict-host', (route) =>
    route.fulfill({
      contentType: 'text/html',
      headers: { 'content-security-policy': policy },
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Strict host</title><link rel="icon" href="data:,"></head>
<body><cedar-embeddable-term-picker terminology-base-url="/"${attribute}></cedar-embeddable-term-picker>
<script type="module" src="/main.js"></script></body></html>`,
    }),
  );
  await page.addInitScript(() => {
    const refused: string[] = [];
    Object.assign(window, { refused });
    document.addEventListener('securitypolicyviolation', (event) =>
      refused.push(`${event.effectiveDirective} ${event.blockedURI}`),
    );
  });
  await stubSearch(page, () => ({
    sources: [source('DOID')],
    results: { class: results([classHit('DOID', 'melanoma'), classHit('DOID', 'skin melanoma')]) },
  }));
  await page.goto('/strict-host');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await search(page, 'melanoma');
  return page.evaluate(() => (window as unknown as { refused: string[] }).refused);
}

test('under a strict content security policy, the nonce a host names admits the picker', async ({ page }) => {
  const refused = await strictHost(page, 'cetp-test');
  expect(refused).toEqual([]);
  // The shadow root's styles applied: the custom properties they declare inside the shadow tree resolve.
  const primary = await page
    .locator('cedar-embeddable-term-picker .picker')
    .evaluate((picker) => getComputedStyle(picker).getPropertyValue('--cedar-color-primary').trim());
  expect(primary).not.toBe('');
  const faces = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family);
  });
  expect(faces.some((family) => family.includes('CEDAR Roboto'))).toBe(true);
});

test('the host-fonts build, which registers no faces of its own, is admitted by the same policy', async ({ page }) => {
  await useHostFontsBuild(page, { hostFaces: false });
  const refused = await strictHost(page, 'cetp-test');
  expect(refused).toEqual([]);
  const primary = await page
    .locator('cedar-embeddable-term-picker .picker')
    .evaluate((picker) => getComputedStyle(picker).getPropertyValue('--cedar-color-primary').trim());
  expect(primary).not.toBe('');
  expect(await page.locator('style[data-cedar-font-faces]').count()).toBe(0);
});

test('without the nonce, the same policy refuses the picker its styles', async ({ page }) => {
  const refused = await strictHost(page, null);
  expect(refused.some((violation) => violation.startsWith('style-src'))).toBe(true);
});

test('under a strict content security policy, a meta csp-nonce tag also admits the picker', async ({ page }) => {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'nonce-cetp-meta'",
    'font-src data:',
    'img-src data:',
    "connect-src 'self'",
  ].join('; ');
  await page.route('**/strict-meta-host', (route) =>
    route.fulfill({
      contentType: 'text/html',
      headers: { 'content-security-policy': policy },
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="csp-nonce" content="cetp-meta"><title>Strict meta host</title><link rel="icon" href="data:,"></head>
<body><cedar-embeddable-term-picker terminology-base-url="/"></cedar-embeddable-term-picker>
<script type="module" src="/main.js"></script></body></html>`,
    }),
  );
  await page.addInitScript(() => {
    const refused: string[] = [];
    Object.assign(window, { refused });
    document.addEventListener('securitypolicyviolation', (event) =>
      refused.push(`${event.effectiveDirective} ${event.blockedURI}`),
    );
  });
  await stubSearch(page, () => ({
    sources: [source('DOID')],
    results: { class: results([classHit('DOID', 'melanoma')]) },
  }));
  await page.goto('/strict-meta-host');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await search(page, 'melanoma');
  const refused = await page.evaluate(() => (window as unknown as { refused: string[] }).refused);
  expect(refused).toEqual([]);
});

test('fails closed without terminologyBaseUrl, emits diagnostic, honors --cedar-* tokens, and exposes validationReport', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route('**/search', (route) => {
    requests.push(route.request().url());
    return route.fulfill({ json: { query: 'melanoma', sources: [], results: {} } });
  });
  await page.route('**/unconfigured-host', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Unconfigured host</title>
<style>:root { --cedar-color-primary: rgb(12, 34, 56); }</style></head>
<body><cedar-embeddable-term-picker></cedar-embeddable-term-picker>
<script type="module" src="/main.js"></script></body></html>`,
    }),
  );
  await page.goto('/unconfigured-host');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();

  // Shared --cedar-* tokens inherit into the shadow tree; --cetp-* overrides them.
  const inheritedPrimary = await page
    .locator('cedar-embeddable-term-picker .picker')
    .evaluate((el) => getComputedStyle(el).getPropertyValue('--cedar-color-primary').trim());
  expect(inheritedPrimary).toBe('rgb(12, 34, 56)');

  // validationReport is a read-only getter returning { valid, issues }.
  const report = await page.evaluate(
    () =>
      (
        document.querySelector('cedar-embeddable-term-picker') as HTMLElement & {
          validationReport: { valid: boolean; issues: unknown[] };
        }
      ).validationReport,
  );
  expect(report).toEqual({ valid: true, issues: [] });

  // Searching without terminologyBaseUrl sends zero requests and emits a diagnostic warning.
  await page.evaluate(() => {
    const diagnostics: unknown[] = [];
    Object.assign(window, { diagnostics });
    document
      .querySelector('cedar-embeddable-term-picker')!
      .addEventListener('diagnostic', (e) => diagnostics.push((e as CustomEvent).detail));
  });
  await page.locator('cedar-embeddable-term-picker input[type=search]').fill('melanoma');
  await expect(page.locator('cedar-embeddable-term-picker .notice')).toContainText('terminologyBaseUrl');
  expect(requests).toEqual([]);
  const diagnostics = await page.evaluate(() => (window as unknown as { diagnostics: unknown[] }).diagnostics);
  expect(diagnostics).toContainEqual(
    expect.objectContaining({ severity: 'warning', code: 'errors.terminologyNotConfigured' }),
  );
});
