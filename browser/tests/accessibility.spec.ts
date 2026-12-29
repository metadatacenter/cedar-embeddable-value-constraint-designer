import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import AxeBuilder from '@axe-core/playwright';
import type { AxeResults, NodeResult } from 'axe-core';

const require = createRequire(import.meta.url);
const AXE_INJECT_SCRIPT =
  readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8') +
  ";window.axe.configure({allowedOrigins:['<same_origin>'],branding:{application:'playwright'}});";
import { Locator, Page, expect, test } from '@playwright/test';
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

/**
 * Automated WCAG checks over the picker's states.
 *
 * A rule engine decides names, roles, ARIA validity, the contrast it can compute and target
 * sizes. It cannot decide focus order or what a screen reader announces. The tags are the
 * designer's: WCAG 2.0, 2.1 and 2.2 at levels A and AA.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * WCAG 2.1's Label in Name, criterion 2.5.3: a control's accessible name contains the text it shows,
 * so that speech input reaches it by its visible label. axe-core's rule for it is experimental, and
 * a tag selection leaves experimental rules out, so it runs by name.
 */
const LABEL_IN_NAME = 'label-content-name-mismatch';

const ANSWER = {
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
        classHit('DOID', 'melanoma', { descendantCount: 31, definition: 'A cell type cancer.' }),
      ],
      { totalCount: 2, distinctLabelCount: 1 },
    ),
    branch: results([branchHit('NCIT', 'Melanoma', 'Melanocytic Neoplasm', 321)], {
      totalCount: 1,
      distinctLabelCount: 1,
    }),
    ontology: results([ontologyHit('MELO', 38, true), ontologyHit('NCIT', 950, false)]),
    valueSet: results([]),
  },
};

/**
 * Check the whole page once its animations finish, so contrast is read at full opacity.
 *
 * A violation fails unless it is pending. axe-core leaves some contrast and target-size checks
 * undecided, and an undecided result fails too, unless it is pending or settled below by
 * measurement. Each settled result is measured again here, so a settlement cannot outlive the
 * colours it was made for.
 */
async function expectAccessible(page: Page, state: string): Promise<void> {
  await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const roots: DocumentOrShadowRoot[] = [document];
    for (const element of document.querySelectorAll('*')) if (element.shadowRoot) roots.push(element.shadowRoot);
    await Promise.all(
      roots
        .flatMap((root) => root.getAnimations())
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    );
  });
  // Inject axe.min.js once per document and run in-page when no child frames exist.
  const runOptions = {
    runOnly: { type: 'tag', values: WCAG },
    rules: { [LABEL_IN_NAME]: { enabled: true } },
    resultTypes: ['violations', 'incomplete'],
  };
  const axeLoaded = await page.evaluate(
    () => typeof (window as unknown as { axe?: { run?: unknown } }).axe?.run === 'function',
  );
  if (!axeLoaded) {
    await page.evaluate(AXE_INJECT_SCRIPT);
  }
  const hasFrames =
    (await page.evaluate(
      () =>
        (
          window as unknown as { axe: { utils: { getFrameContexts(c: unknown): unknown[] } } }
        ).axe.utils.getFrameContexts(document).length,
    )) > 0;
  const scan: AxeResults = !hasFrames
    ? await page.evaluate(
        (opts) =>
          (window as unknown as { axe: { run(c: unknown, o: unknown): Promise<AxeResults> } }).axe.run(document, opts),
        runOptions,
      )
    : await new AxeBuilder({ page })
        .options({ rules: { [LABEL_IN_NAME]: { enabled: true } }, resultTypes: ['violations', 'incomplete'] })
        .withTags(WCAG)
        .analyze();
  const evaluated = [scan.passes, scan.violations, scan.incomplete, scan.inapplicable].flat();
  expect(
    evaluated.some((result) => result.id === LABEL_IN_NAME),
    `${LABEL_IN_NAME} did not run`,
  ).toBe(true);
  const { violations, incomplete } = scan;
  // A label on an element whose role takes none is ignored by screen readers, decided or not.
  const ignoredLabels = incomplete.filter((result) => result.id === 'aria-prohibited-attr');
  const failures: string[] = [];
  for (const violation of [...violations, ...ignoredLabels])
    for (const node of violation.nodes)
      if (!(await pending(page, violation.id, node.target)))
        failures.push(`${violation.id}: ${JSON.stringify(node.target)}`);
  for (const result of incomplete.filter((result) => UNDECIDED.includes(result.id)))
    for (const node of result.nodes) {
      if (await pending(page, result.id, node.target)) continue;
      const settlement = await settled(page, result.id, node.target);
      if (settlement === undefined) {
        const why = [...node.any, ...node.all, ...node.none].map((check) => check.message).join(' ');
        failures.push(`undecided ${result.id}: ${JSON.stringify(node.target)} (${why})`);
        continue;
      }
      const contrast = await measuredContrast(page, node.target);
      if (contrast.ratio < MINIMUM_CONTRAST || Math.abs(contrast.ratio - settlement.measured.ratio) > 0.1)
        failures.push(
          `settled ${result.id}: ${settlement.selector} now measures ${contrast.ratio.toFixed(2)}:1, ` +
            `${contrast.text} on ${contrast.background}, where ${settlement.measured.ratio}:1 was recorded`,
        );
    }
  expect(failures, state).toEqual([]);
}

const picker = (page: Page) => page.locator('cedar-embeddable-term-picker');

/**
 * Temporary rule exceptions; currently empty so any violation fails the test.
 *
 * Each exception names its elements by a selector they match. The selector axe-core reports is
 * built from whatever attribute is rarest on the page, so it changes when an unrelated attribute
 * does, and matching its text would excuse other elements or stop excusing these.
 */
const PENDING: readonly { readonly rule: string; readonly selector: string }[] = [];

/** The rules whose undecided results are settled here rather than discarded. */
const UNDECIDED = ['color-contrast', 'target-size'];

/** WCAG 2.2's 1.4.3 minimum for text below the large size, which every settled text is. */
const MINIMUM_CONTRAST = 4.5;

/**
 * Undecided results settled by measuring the screen, each with what was measured and why it passes.
 *
 * The narrow layout produces most of them. There a few columns run out of room: text overflows its
 * box or is cut at an edge, and axe-core then cannot tell what is painted behind it. The
 * measurement does not need to: it hides the text, reads the commonest colour left where the text
 * was, and compares the text's own colour with it.
 */
const SETTLED: readonly Settled[] = [
  {
    rule: 'color-contrast',
    selector: '.scope-editor select',
    measured: { ratio: 16.1, text: '#212121', background: '#ffffff' },
    why:
      'The shared select chevron is two gradient strokes, and axe-core computes no contrast over a ' +
      "gradient. The strokes sit in the padding beyond the value, and the value is drawn on the control's white.",
  },
  {
    rule: 'color-contrast',
    selector: '.child > .version.pinned',
    measured: { ratio: 9.82, text: '#173f3e', background: '#e2eff0' },
    why: 'WebKit reports the wrapping pinned-version span as obscured by itself. Its glyphs receive the hit test below; the screenshot probe remeasures their painted background on every undecided result.',
  },
  {
    rule: 'color-contrast',
    selector: '.detail dt',
    measured: { ratio: 6.87, text: '#555555', background: '#f4f6f6' },
    why: 'WebKit reports the definition-list label as partly obscured. Its visible text sits on the detail surface; the screenshot probe measures that surface again on every run.',
  },
  {
    rule: 'color-contrast',
    selector: '.row.pick:not(.marked) > .meta.inline',
    measured: { ratio: 7.46, text: '#555555', background: '#ffffff' },
    why:
      'At 375px an ontology row takes two lines, and some of the points axe-core samples in the ' +
      "count's box fall outside its text and on the row. Nothing else is drawn there: the pixels " +
      "behind the count are the row's white.",
  },
];

interface Settled {
  readonly rule: 'color-contrast';
  readonly selector: string;
  readonly measured: { readonly ratio: number; readonly text: string; readonly background: string };
  readonly why: string;
}

/** Whether the element an axe-core finding points at is one of the exceptions for its rule. */
async function pending(page: Page, rule: string, target: NodeResult['target']): Promise<boolean> {
  const selectors = PENDING.filter((entry) => entry.rule === rule).map((entry) => entry.selector);
  return selectors.length > 0 && (await page.evaluate(matchesAt, { target, selectors }));
}

/** The settlement for an undecided result, if its element is one the list covers. */
async function settled(page: Page, rule: string, target: NodeResult['target']): Promise<Settled | undefined> {
  for (const entry of SETTLED.filter((entry) => entry.rule === rule))
    if (await page.evaluate(matchesAt, { target, selectors: [entry.selector] })) return entry;
  return undefined;
}

/**
 * Whether the element at an axe-core target matches one of the selectors. A target lists one entry
 * a frame; an entry is a selector, or a path of selectors that crosses shadow roots.
 */
function matchesAt({ target, selectors }: { target: NodeResult['target']; selectors: readonly string[] }): boolean {
  const path = target.at(-1);
  let scope: ParentNode = document;
  let element: Element | null = null;
  for (const step of typeof path === 'string' ? [path] : (path ?? [])) {
    element = scope.querySelector(step);
    if (element === null) return false;
    scope = element.shadowRoot ?? element;
  }
  return element !== null && selectors.some((selector) => element.matches(selector));
}

/**
 * The contrast of an element's text with what is painted behind it, read from the screen.
 *
 * The text's colour is its computed one. The background is the commonest colour in a screenshot of
 * the area its text covers, taken with that text made transparent, so whatever paints there is
 * measured without deciding which element it belongs to. Each function sent to the page finds the
 * element again, as `matchesAt` does, since such a function takes nothing with it.
 */
async function measuredContrast(
  page: Page,
  target: NodeResult['target'],
): Promise<{ ratio: number; text: string; background: string }> {
  const area = await page.evaluate((target) => {
    const path = target.at(-1);
    let scope: ParentNode = document;
    let element: HTMLElement | null = null;
    for (const step of typeof path === 'string' ? [path] : (path ?? [])) {
      element = scope.querySelector<HTMLElement>(step);
      if (element === null) throw new Error(`nothing at ${JSON.stringify(target)}`);
      scope = element.shadowRoot ?? element;
    }
    element!.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const range = document.createRange();
    range.selectNodeContents(element!);
    let rects = [...range.getClientRects()].filter((rect) => rect.width > 0 && rect.height > 0);
    if (rects.length === 0) {
      // A select draws its chosen option itself and exposes no text range. Its content box
      // holds that text, and its end padding holds the chevron.
      const box = element!.getBoundingClientRect();
      const style = getComputedStyle(element!);
      const x = box.left + element!.clientLeft + parseFloat(style.paddingLeft);
      const y = box.top + element!.clientTop + parseFloat(style.paddingTop);
      const width = element!.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = element!.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      rects = [new DOMRect(x, y, width, height)];
    }
    const left = Math.floor(Math.max(0, Math.min(...rects.map((rect) => rect.left))));
    const top = Math.floor(Math.max(0, Math.min(...rects.map((rect) => rect.top))));
    const right = Math.ceil(Math.min(innerWidth, Math.max(...rects.map((rect) => rect.right))));
    const bottom = Math.ceil(Math.min(innerHeight, Math.max(...rects.map((rect) => rect.bottom))));
    const color = getComputedStyle(element!).color;
    element!.style.setProperty('color', 'transparent', 'important');
    element!.style.setProperty('-webkit-text-fill-color', 'transparent', 'important');
    return { clip: { x: left, y: top, width: right - left, height: bottom - top }, color };
  }, target);
  const shot = await page.screenshot({ clip: area.clip, animations: 'disabled', caret: 'hide' });
  const background = await page.evaluate(
    async ({ target, png }) => {
      const path = target.at(-1);
      let scope: ParentNode = document;
      let element: HTMLElement | null = null;
      for (const step of typeof path === 'string' ? [path] : (path ?? [])) {
        element = scope.querySelector<HTMLElement>(step);
        scope = element!.shadowRoot ?? element!;
      }
      element!.style.removeProperty('color');
      element!.style.removeProperty('-webkit-text-fill-color');
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const pixels = context.getImageData(0, 0, image.width, image.height).data;
      const counts = new Map<number, number>();
      for (let index = 0; index < pixels.length; index += 4) {
        const key = (pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2];
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      const commonest = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      return [(commonest >> 16) & 255, (commonest >> 8) & 255, commonest & 255];
    },
    { target, png: shot.toString('base64') },
  );
  const [r, g, b, alpha = 1] = area.color.match(/[\d.]+/g)!.map(Number);
  const text = [r, g, b].map((channel, index) => channel * alpha + background[index] * (1 - alpha));
  const ratio = contrastOf(text, background);
  return { ratio: Math.round(ratio * 100) / 100, text: hex(text), background: hex(background) };
}

function contrastOf(one: readonly number[], other: readonly number[]): number {
  const luminance = (rgb: readonly number[]) => {
    const [r, g, b] = rgb.map((channel) => {
      const value = channel / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [lighter, darker] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

const hex = (rgb: readonly number[]) =>
  `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;

// Give each rendered state its own test budget. Five complete axe scans in one test
// exhausted thirty seconds during the final scan despite successful UI transitions.
test('the picker opened is accessible', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await openPicker(page);
  await expectAccessible(page, 'opened');
});

const answerTabs = ['Terms', 'Branches', 'Ontologies', 'Value sets'];
for (const [index, label] of answerTabs.entries()) {
  test(`the ${label} tab of an answer is accessible`, async ({ page }) => {
    await stubSearch(page, () => ANSWER);
    await openPicker(page);
    await search(page, 'melanoma');
    const tabs = picker(page).locator('.tab');
    // Keep the inventory explicit so a new tab cannot silently escape this scan.
    await expect(tabs).toHaveCount(answerTabs.length);
    await expect(tabs.nth(index)).toContainText(label);
    await tabs.nth(index).click();
    await expectAccessible(page, label);
  });
}

test('a Branches group says whether it is open, and is accessible open', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await openPicker(page);
  await search(page, 'melanoma');
  await picker(page)
    .getByRole('tab', { name: /Branches/ })
    .click();
  const group = picker(page).locator('.rowhead').first();
  await expect(group).toHaveAttribute('aria-expanded', 'false');
  await group.click();
  await expect(group).toHaveAttribute('aria-expanded', 'true');
  await expectAccessible(page, 'Branches group open');
});

/**
 * Reach the row states in the order an author does: open a fold on the first tab, show the third
 * tab and mark its first row, then open that row. Each state is scanned in a test of its own, so
 * one test's deadline does not have to hold three scans. Every test takes every step up to its
 * state, so each scan sees the page the combined test saw.
 */
async function openRowStates(
  page: Page,
  mode: string,
  width: number,
  until: 'opened fold' | 'marked row' | 'opened row',
) {
  await page.setViewportSize({ width, height: 900 });
  await stubSearch(page, () => ANSWER);
  await stubHierarchy(page, () => null);
  await page.goto(`/?mode=${mode}`);
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await picker(page).locator('.rowhead').first().click();
  await expect(picker(page).locator('.child').first()).toHaveClass(/marked/);
  if (until === 'opened fold') return;
  await picker(page).locator('.tab').nth(2).click();
  const rows = picker(page).locator('.row.pick');
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/marked/);
  if (until === 'marked row') return;
  await rows.first().locator('.opens').press('Enter');
}

for (const [mode, width] of [
  ['constraint', 1280],
  ['constraints', 375],
] as const) {
  for (const state of ['opened fold', 'marked row', 'opened row'] as const) {
    test(`${state}, ${mode} at ${width}px`, async ({ page }) => {
      await openRowStates(page, mode, width, state);
      await expectAccessible(page, state);
    });
  }
}

test('the narrowing panel', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  const chip = picker(page).locator('.filter-chip > button').first();
  // The chip controls the panel only while there is one.
  await expect(chip).not.toHaveAttribute('aria-controls');
  await chip.click();
  await expect(picker(page).locator('.filter-popover')).toBeVisible();
  await expect(chip).toHaveAttribute('aria-controls', 'narrowing-panel');
  await expectAccessible(page, 'narrowing panel');
});

test('a constraint set in its tables', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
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
  await search(page, 'melanoma');
  await expectAccessible(page, 'constraint set');
});

test("a branch's scope, the inactive-term toggle and the obsolete-term warning", async ({ page }) => {
  // Tall enough that both open rows fit the table's scrolling region, so nothing covers its heading.
  await page.setViewportSize({ width: 1280, height: 1800 });
  await stubSearch(page, (body) => ({
    ...ANSWER,
    results: {
      class: results([
        { ...classHit('DOID', 'retired disease', { obsolete: true }), termIri: body.query || 'urn:retired' },
      ]),
    },
  }));
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await picker(page).evaluate((node) => {
    const element = node as HTMLElement & { selectionMode: string; constraintSet: object };
    element.selectionMode = 'constraints';
    element.constraintSet = {
      constraints: [
        {
          sourceType: 'ontology-branch',
          sourceId: 'DOID',
          sourceSystem: 'bioportal',
          branchRootId: 'urn:doid:cancer',
          branchRootName: 'cancer',
          searchDepth: 0,
          operator: 'descendant-of',
        },
        {
          sourceType: 'ontology-term',
          sourceId: 'urn:doid:retired',
          sourceName: 'retired disease',
          ontologyId: 'DOID',
          sourceSystem: 'bioportal',
        },
      ],
      actions: [],
    };
  });
  const table = picker(page).locator('cetp-constraint-table');
  await table.getByRole('button', { name: /cancer/ }).click();
  await table.getByRole('button', { name: /retired disease/ }).click();
  await expect(table.locator('.obsolete-warning')).toBeVisible();
  // The initial search resolves both releases and reloads the two expanded rows. Wait for
  // their metadata to return so the Descendants row cannot move the select mid-screenshot.
  await expect(table.locator('code.hash')).toHaveCount(2);
  await expect(table.getByText('Descendants', { exact: true })).toHaveCount(2);
  await expect(table.getByLabel('Branch scope')).toHaveValue('descendant-of');
  await expectAccessible(page, 'branch scope and inactive terms');
});

test('a control that shows a value is named by that value, then by what it is for', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubHierarchy(page, () => null);
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  const chip = picker(page).locator('.filter-chip > button').first();
  await expect(chip).toHaveAccessibleName('All ontologies');

  // Narrowed, the chip shows the acronyms, and speech input reaches it by them.
  await chip.click();
  await picker(page).getByRole('checkbox', { name: /^NCIT/ }).check();
  await picker(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(chip.locator('.value')).toHaveText('NCIT');
  await expect(chip).toHaveAccessibleName('NCIT ontology');
  await chip.click();
  await picker(page).getByRole('checkbox', { name: /^MELO/ }).check();
  // Narrowing asks again, and its answer closes any row opened before it lands, so the row below
  // is opened only once the narrowed search has settled.
  const narrowed = page.waitForResponse(
    (response) =>
      response.url().endsWith('/search') &&
      response.request().method() === 'POST' &&
      JSON.stringify(response.request().postDataJSON() ?? {}).includes('MELO'),
  );
  await picker(page).getByRole('button', { name: 'Apply', exact: true }).click();
  await narrowed;
  await expect(page.locator('cedar-embeddable-term-picker .working')).toHaveClass(/\bidle\b/);
  await expect(chip.locator('.value')).toHaveText('NCIT, MELO');
  await expect(chip).toHaveAccessibleName('NCIT, MELO ontologies');
  // The title repeats the acronyms for a pointer and is not read a second time.
  await expect(chip).toHaveAttribute('title', 'NCIT, MELO');
  await expect(chip).toHaveAccessibleDescription('');
  await expectAccessible(page, 'narrowed chip');

  // A row's release count is named by the count it shows, then by whose releases they are.
  await picker(page).locator('.rowhead').first().click();
  const counts = picker(page).locator('button.of');
  const shown = (buttons: Element[]) => buttons.map((button) => button.firstChild?.textContent?.trim());
  await expect(counts).toHaveCount(2);
  expect(await counts.evaluateAll(shown)).toEqual(['of 3', 'of 15']);
  await expect(counts.first()).toHaveAccessibleName('of 3 releases of NCIT');
  await expect(counts.nth(1)).toHaveAccessibleName('of 15 releases of DOID');
  await expect(counts.first()).toHaveAttribute('title', 'Show all 3 releases of NCIT');
  await expect(counts.first()).toHaveAccessibleDescription('');
  await expectAccessible(page, 'release counts');

  // The same in Hungarian, where the count reads "/ 3".
  await picker(page).evaluate((element) => element.setAttribute('language', 'hu'));
  await expect(chip).toHaveAccessibleName('NCIT, MELO ontológiák');
  await expect(counts.first()).toHaveAccessibleName('/ 3 kiadás (NCIT)');
  expect(await counts.evaluateAll(shown)).toEqual(['/ 3', '/ 15']);
  await expectAccessible(page, 'release counts in Hungarian');
});

const VERSIONS = [
  { id: 'hash-c-0123456789abcdef', effectiveDate: '2026-07-01', declaredVersion: '26.07d' },
  { id: 'hash-b-0123456789abcdef', effectiveDate: '2026-06-03', declaredVersion: '26.06e' },
  { id: 'hash-a-0123456789abcdef', effectiveDate: '2026-05-06' },
];

/**
 * Answers the search, NCIT's release history and a hierarchy with an ancestor and two children,
 * so a marked term draws a tree with twists, terms and a release to pin.
 */
async function stubTree(page: Page): Promise<void> {
  await stubSearch(page, (body) =>
    body.includeVersions
      ? {
          sources: [
            source('NCIT', {
              name: 'National Cancer Institute Thesaurus',
              versionCount: 3,
              declaredVersion: '26.07d',
              versions: VERSIONS,
            }),
          ],
          results: { ontology: results([]) },
        }
      : ANSWER,
  );
  await stubHierarchy(page, (query) => ({
    sourceAcronym: query.get('source_acronym'),
    termIri: query.get('term_iri'),
    termLabel: 'Melanoma',
    path: [{ termIri: 'http://ncit/Neoplasm', termLabel: 'Melanocytic Neoplasm' }],
    children: [
      { termIri: 'http://ncit/Acral', termLabel: 'Acral Melanoma', hasChildren: true, descendantCount: 3 },
      { termIri: 'http://ncit/Nodular', termLabel: 'Nodular Melanoma', hasChildren: false, descendantCount: 0 },
    ],
    totalCount: 2,
    descendantCount: 321,
  }));
}

/** Marks the first term of the first fold, which draws its tree. */
async function markTree(page: Page): Promise<void> {
  await picker(page).locator('.rowhead').first().click();
  await picker(page).locator('.child').first().locator('.opens').click();
  await expect(picker(page).locator('.tree button.twist')).toHaveCount(3);
}

async function openWithTree(page: Page): Promise<void> {
  await stubTree(page);
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await markTree(page);
}

for (const width of [1280, 375]) {
  test(`a marked term's tree, an opened node, the release history and a pinned release at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openWithTree(page);
    await expectAccessible(page, 'tree');
    await picker(page).locator('.tree button.twist').first().click();
    await expect(picker(page).locator('.tree button.term').first()).toHaveAttribute('aria-expanded', 'true');
    await expectAccessible(page, 'opened node');
    await picker(page).locator('.child').first().locator('button.of').click();
    await expect(picker(page).locator('.history button.release')).toHaveCount(3);
    await expectAccessible(page, 'release history');
    await picker(page).locator('.history button.release').nth(1).click();
    await expect(picker(page).locator('.child').first().locator('.version')).toHaveText('26.06e');
    // Read the pinned identity in full before measuring its contrast; the history
    // click can leave this now-wrapping summary partly above the scroll viewport.
    await picker(page).locator('.child').first().locator('.version').scrollIntoViewIfNeeded();
    expect(
      await picker(page)
        .locator('.child')
        .first()
        .locator('.version')
        .evaluate((element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          const root = element.getRootNode() as ShadowRoot;
          return [...range.getClientRects()].every((box) =>
            [box.left + 1, box.left + box.width / 2, box.right - 1].every((x) =>
              element.contains(root.elementFromPoint(x, box.top + box.height / 2)),
            ),
          );
        }),
      'the complete pinned label is unobstructed',
    ).toBe(true);
    await expectAccessible(page, 'pinned release');
    await picker(page).evaluate((element) => element.setAttribute('language', 'hu'));
    await picker(page).locator('.child').first().locator('.version').scrollIntoViewIfNeeded();
    await expectAccessible(page, 'pinned release in Hungarian');
  });
}

test("the tree's picked term and the release being read say so, and stay framed in a forced palette", async ({
  page,
  browserName,
}) => {
  await openWithTree(page);
  const picked = picker(page).getByRole('treeitem', { selected: true });
  await expect(picked).toHaveCount(1);
  await expect(picked).toHaveText('Melanoma');
  // The term says whether it is open. The twist beside it is for a pointer, and is heard only as a title.
  await expect(picked).toHaveAttribute('aria-expanded', /^(true|false)$/);
  await expect(picker(page).locator('.tree button.twist').first()).toHaveAttribute('aria-hidden', 'true');
  await expect(picker(page).locator('.tree button.twist').first()).toHaveAttribute('title', /^(Expand|Collapse) /);
  await picker(page).locator('.child').first().locator('button.of').click();
  const current = picker(page).locator('.history button.release[aria-current="true"]');
  await expect(picker(page).locator('.history button.release')).toHaveCount(3);
  await expect(current).toHaveCount(1);
  await expect(current).toHaveClass(/\bon\b/);
  // Playwright emulates a forced palette in Chromium alone.
  if (browserName !== 'chromium') return;
  await page.emulateMedia({ forcedColors: 'active' });
  for (const selected of [picked, current])
    expect(await selected.evaluate((element) => getComputedStyle(element).outlineStyle)).toBe('solid');
});

/**
 * Hovers a control and checks the page, then focuses it from the keyboard and checks again, so a
 * hover colour and a focus ring are each read as drawn.
 */
async function hoveredAndFocused(page: Page, kind: string, control: Locator): Promise<void> {
  await control.hover();
  await expectAccessible(page, `${kind}, hovered`);
  // A key pressed first makes the browser treat the focus as the keyboard's, and draw its ring.
  await page.mouse.move(0, 0);
  await page.keyboard.press('Tab');
  await control.focus();
  expect(await control.evaluate((element) => element.matches(':focus-visible')), kind).toBe(true);
  await expectAccessible(page, `${kind}, focused`);
}

test.describe('each kind of control, hovered and focused', () => {
  test.beforeEach(async ({ page }) => {
    await stubTree(page);
    await page.goto('/?mode=constraints');
    await picker(page).locator('.picker').waitFor();
    await search(page, 'melanoma');
    // Narrowed first, so the chip shows its clear segment, and the narrowed answer is waited for:
    // it replaces the rows, and a tree opened before it arrived would go with them.
    await picker(page).locator('.filter-chip > button').first().click();
    await picker(page).getByRole('checkbox', { name: /^NCIT/ }).check();
    const narrowed = page.waitForResponse(
      (response) => response.url().endsWith('/search') && (response.request().postDataJSON()?.sources ?? []).length > 0,
    );
    await picker(page).getByRole('button', { name: 'Apply', exact: true }).click();
    await narrowed;
    await expect(picker(page).locator('.working')).toHaveClass(/idle/);
    await markTree(page);
    await picker(page).locator('.child').first().locator('button.of').click();
    await expect(picker(page).locator('.history button.release')).toHaveCount(3);
  });
  const controls: Readonly<Record<string, string>> = {
    'the primary button': '.actions .primary',
    'a secondary button': '.actions button:not(.primary)',
    'the narrowing chip': '.filter-chip > button',
    "the chip's clear segment": '.filter-chip > .clear',
    'a group head': '.rowhead',
    "a row's release count": 'button.of',
    'a release in the history': '.history button.release',
    "a tree's twist": '.tree button.twist',
    "a tree's term": '.tree button.term',
    'the select button': '.hierarchy-choice .use',
    'a tab': '.tab:not(.active)',
    "a row's name": '.child.pick > .opens',
    'the search box': '.search input',
  };
  // Each control gets the normal test deadline instead of sharing it across 26 axe scans.
  for (const [kind, selector] of Object.entries(controls)) {
    test(kind, async ({ page }) => {
      await hoveredAndFocused(page, kind, picker(page).locator(selector).first());
    });
  }
});

test("the narrowing panel's finder, a checkbox and its buttons, hovered and focused", async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await picker(page).locator('.filter-chip > button').first().click();
  await expect(picker(page).locator('.candidate input')).toHaveCount(2);
  for (const [kind, selector] of Object.entries({
    "the panel's finder": '.finder input',
    'a checkbox': '.candidate input',
    "the panel's apply button": '.filter-popover .primary',
    "the panel's other buttons": '.filter-popover footer button:not(.primary)',
  }))
    await hoveredAndFocused(page, kind, picker(page).locator(selector).first());
});

test('the vocabulary and release selector, hovered and focused', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await page.goto('/?mode=term');
  await picker(page).locator('.picker').waitFor();
  await picker(page).evaluate((element) =>
    Object.assign(element, {
      sources: [{ sourceAcronym: 'NCIT' }, { sourceAcronym: 'DOID', version: { id: 'hash' } }],
    }),
  );
  await expect(picker(page).locator('.scope-selector select')).toBeVisible();
  await search(page, 'melanoma');
  await expectAccessible(page, 'selector');
  await hoveredAndFocused(page, 'the selector', picker(page).locator('.scope-selector select'));
});

async function propertyDetail(page: Page, releases = false): Promise<void> {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  const parent = {
    iri: 'urn:related',
    kind: 'object',
    label: 'related to',
    obsolete: false,
    parents: [],
    literals: [],
  };
  const property = {
    iri: 'urn:part',
    kind: 'object',
    label: 'part of',
    obsolete: false,
    parents: ['urn:related'],
    literals: [
      { predicate: 'http://www.w3.org/2000/01/rdf-schema#comment', lang: 'fr', value: 'une relation de partie' },
    ],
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
                  sourceName: 'Relation Ontology',
                  versionId: 'ro-v2',
                  property: { ...property, hasChildren: false },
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
  await page.route('**/properties/hierarchy?*', (route) =>
    route.fulfill({
      json: {
        selected: { sourceAcronym: 'RO', versionId: 'ro-v2', property },
        ancestors: [parent],
        children: [
          {
            iri: 'urn:sub',
            kind: 'object',
            label: 'sub part',
            obsolete: false,
            parents: ['urn:part'],
            hasChildren: true,
          },
        ],
        currentOffset: 0,
      },
    }),
  );
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await picker(page).evaluate((element) => Object.assign(element, { termTypes: ['property'] }));
  // Wait for the property-only configuration and its search to settle before opening a group.
  // The development host starts with a disease query, which may already have supplied a count.
  await expect(picker(page).getByRole('tab')).toHaveText([/^\s*Properties(?:\s+\d+)?\s*$/]);
  await search(page, 'part');
  await picker(page)
    .getByRole('button', { name: /part of.*in 1 ontology/ })
    .click();
  const row = picker(page).getByRole('button', {
    name: 'part of in RO · Relation Ontology, object property',
    exact: true,
  });
  await row.click();
  await expect(picker(page).locator('cetp-property-detail .tree')).toBeVisible();
  if (releases) {
    await picker(page).locator('.release-toggle').click();
    await expect(picker(page).getByRole('group', { name: 'Property ontology releases' })).toBeVisible();
  }
}

// Keep all ten scans while sharing them across workers instead of serializing them in one test.
test('property detail: the hierarchy', async ({ page }) => {
  await propertyDetail(page);
  await expectAccessible(page, 'property detail');
});

for (const [language, name] of Object.entries({
  en: 'part of in RO · Relation Ontology, object property',
  hu: 'part of (RO · Relation Ontology), objektumtulajdonság',
}))
  test(`a property row is named by the words it shows, in ${language}`, async ({ page }) => {
    await propertyDetail(page);
    await picker(page).evaluate((element, language) => Object.assign(element, { language }), language);
    const row = picker(page).locator('button.opens[aria-expanded="true"]');
    await expect(row).toHaveText('RO · Relation Ontology');
    await expectAccessible(page, `property row in ${language}`);
    await expect(row).toHaveAccessibleName(name);
  });

test("property detail: each of the hierarchy's targets is as tall as the smallest target may be", async ({ page }) => {
  await propertyDetail(page);
  const terms = picker(page).locator('cetp-property-detail .tree button.term');
  await expect(terms).toHaveCount(3);
  for (const term of await terms.all()) expect((await term.boundingBox())!.height).toBeGreaterThanOrEqual(24);
});

test('property detail: ontology releases', async ({ page }) => {
  await propertyDetail(page, true);
  await expectAccessible(page, 'property releases');
});

for (const [kind, selector] of Object.entries({
  "the property's release toggle": '.release-toggle',
  'a property release': 'cetp-property-detail button.release',
  "a property's parent": 'cetp-property-detail button.term',
  "the property's select button": 'cetp-property-detail .use',
}))
  test(`property detail: ${kind}, hovered and focused`, async ({ page }) => {
    await propertyDetail(page, true);
    await hoveredAndFocused(page, kind, picker(page).locator(selector).first());
  });

test("the value constraint designer's composition, its Exclude section, its dialogs and their published form", async ({
  page,
}) => {
  await stubSearch(page, () => ANSWER);
  await stubHierarchy(page, () => null);
  await page.goto('/');
  const tumours = 'https://repo.metadatacenter.org/value-constraints/88888888-8888-4888-8888-888888888888';
  const benign = 'https://repo.metadatacenter.org/value-constraints/99999999-9999-4999-8999-999999999999';
  const melanoma = {
    sourceType: 'ontology-term',
    sourceId: 'http://purl.obolibrary.org/obo/DOID_1909',
    sourceName: 'melanoma',
    label: 'melanoma',
    ontologyId: 'DOID',
    source: 'DOID',
    sourceSystem: 'bioportal',
    termType: 'OntologyClass',
  };
  // A stored draft composing every way the designer offers: a reference, a group and exclusions.
  await page.evaluate(
    async ({ tumours, benign, melanoma }) => {
      await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
      document.body.innerHTML = '';
      const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
        config: object;
        loadArtifact: (source: string) => void;
      };
      el.config = { terminologyBaseUrl: '/' };
      document.body.appendChild(el);
      el.loadArtifact(
        [
          'type: value-constraint',
          'id: "https://repo.metadatacenter.org/value-constraints/77777777-7777-4777-8777-777777777777"',
          'name: "Composed neoplasms"',
          'status: draft',
          'version: 0.0.1',
          'modelVersion: 1.7.0',
          'datatype: iri',
          'values:',
          '  - type: reference',
          `    id: "${tumours}"`,
          '    version: "1.0.0"',
          '  - type: intersection',
          '    of:',
          '      - type: class',
          '        sourceSystem: "bioportal"',
          '        sourceAcronym: "DOID"',
          `        termIri: "${melanoma.sourceId}"`,
          '        termType: class',
          '        termLabel: "melanoma"',
          '      - type: reference',
          `        id: "${tumours}"`,
          '        version: "1.0.0"',
          'exclude:',
          '  - type: reference',
          `    id: "${benign}"`,
          '    version: "2.0.0"',
          '',
        ].join('\n'),
      );
    },
    { tumours, benign, melanoma },
  );
  const host = page.locator('cedar-embeddable-value-constraint-designer');
  await expect(host.locator('details.vc-exclude')).toHaveAttribute('open', '');
  await expect(host.locator('.vc-intersection-card')).toBeVisible();
  await expectAccessible(page, 'composition while editing');

  await host.getByRole('button', { name: 'Reference value constraint…' }).last().click();
  const referenceDialog = host.locator('dialog.vc-reference-dialog');
  await referenceDialog.getByLabel('Version').fill('latest');
  await referenceDialog.getByRole('button', { name: 'Add reference' }).click();
  await expect(referenceDialog.locator('.ced-field-error')).toBeVisible();
  await expectAccessible(page, 'reference dialog with an error');
  await referenceDialog.getByRole('button', { name: 'Cancel' }).click();

  await host.locator('details.vc-exclude').getByRole('button', { name: 'Choose excluded terms…' }).click();
  await expect(host.locator('dialog.vc-term-dialog cetp-term-picker input[type=search]')).toBeVisible();
  await expectAccessible(page, 'excluded-term dialog');
  await host.locator('dialog.vc-term-dialog').getByRole('button', { name: 'Cancel' }).click();

  await host.evaluate((node) => {
    const el = node as HTMLElement & { readOnly: boolean };
    el.readOnly = true;
  });
  await expect(host.locator('.vc-composition--readonly')).toBeVisible();
  await expectAccessible(page, 'published composition');
});

test("the value constraint designer's term preview and its comparison with the previous version", async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubHierarchy(page, () => null);
  let unavailable = false;
  await page.route('**/value-constraints/expand', async (route) => {
    const body = route.request().postDataJSON() as { offset: number; limit: number };
    const answer = unavailable
      ? {
          status: 'unavailable',
          total: 0,
          totalCapped: false,
          offset: 0,
          limit: 50,
          members: [],
          diagnostics: ['A reference has no resolved rules.'],
        }
      : {
          status: 'complete',
          total: 50_000,
          totalCapped: true,
          offset: body.offset,
          limit: body.limit,
          members: Array.from({ length: body.limit }, (_, i) => ({
            iri: `http://purl.obolibrary.org/obo/DOID_${1000 + body.offset + i}`,
            code: `DOID:${1000 + body.offset + i}`,
            display: i === 2 ? null : `melanoma ${body.offset + i + 1}`,
            sourceAcronym: 'DOID',
            inactive: i % 7 === 0,
          })),
          diagnostics: ['NCIT is read at its latest release.'],
        };
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer) });
  });
  await page.goto('/');
  await page.evaluate(async () => {
    await customElements.whenDefined('cedar-embeddable-value-constraint-designer');
    document.body.innerHTML = '';
    const el = document.createElement('cedar-embeddable-value-constraint-designer') as HTMLElement & {
      config: object;
      loadArtifact: (source: object | string) => void;
      currentArtifact: Record<string, unknown>;
    };
    const term = (n: number, display: string, inactive = false) => ({
      iri: `http://purl.obolibrary.org/obo/DOID_${n}`,
      code: `DOID:${n}`,
      display,
      system: 'http://purl.obolibrary.org/obo/doid.owl',
      inactive,
    });
    el.config = {
      terminologyBaseUrl: '/',
      diffValueConstraints: async () => ({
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
        pathsChangedCount: 0,
        metadataChangedCount: 0,
        added: [term(9, 'nodular melanoma')],
        removed: [term(8, 'old melanoma')],
        newlyObsolete: [term(7, 'retired melanoma', true)],
        labelsChanged: [
          {
            iri: 'http://purl.obolibrary.org/obo/DOID_6',
            beforeDisplay: 'skin melanoma',
            afterDisplay: 'cutaneous melanoma',
          },
        ],
        pathsChanged: [],
        metadataChanged: [],
        diagnostics: ['DOID is read at its latest release.'],
      }),
    };
    document.body.appendChild(el);
    el.loadArtifact(
      [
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
      ].join('\n'),
    );
    el.loadArtifact({
      ...el.currentArtifact,
      'pav:previousVersion': 'https://repo.metadatacenter.org/value-constraints/44444444-4444-4444-8444-444444444444',
    });
  });
  const host = page.locator('cedar-embeddable-value-constraint-designer');

  await host.getByRole('tab', { name: 'Preview', exact: true }).click();
  await expect(host.locator('.vc-term-table tbody tr')).toHaveCount(50);
  await expect(host.locator('.vc-preview .vc-notice')).toHaveCount(2);
  await host.getByRole('button', { name: 'Download JSON' }).click();
  await expect(host.locator('.vc-preview-export .vc-notice')).toBeVisible();
  await expectAccessible(page, 'term preview at the safety limit, with a download cut short');

  unavailable = true;
  await host.getByRole('button', { name: 'Refresh' }).click();
  await expect(host.locator('.vc-preview .vc-notice[role=alert]')).toBeVisible();
  await expectAccessible(page, 'term preview unavailable');

  await host.getByRole('tab', { name: 'Version', exact: true }).click();
  await host.getByRole('button', { name: 'Compare with previous version' }).click();
  const summaries = host.locator('.vc-diff-section summary');
  await expect(summaries).toHaveCount(4);
  for (const summary of await summaries.all()) await summary.click();
  await expect(host.locator('.vc-diff tbody tr')).toHaveCount(4);
  await expectAccessible(page, 'comparison with the previous version, every section open');

  await host.evaluate((node) => {
    (node as HTMLElement & { readOnly: boolean }).readOnly = true;
  });
  await host.getByRole('tab', { name: 'Preview', exact: true }).click();
  await expect(host.locator('.vc-preview .vc-notice[role=alert]')).toBeVisible();
  await expectAccessible(page, 'term preview when read only');
});
