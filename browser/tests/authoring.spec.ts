import { Locator, Page, expect, test } from '@playwright/test';
import { classHit, openPicker, results, search, source, stubHierarchy, stubSearch, tabKey } from './support';

/**
 * Choosing constraints with a keyboard, a short window or a hurried hand: the tree's keys, the Done
 * that waits, the search that failed, the terms left out of an ontology, and the way out.
 */

const picker = (page: Page) => page.locator('cedar-embeddable-term-picker');

const SOURCES = [
  source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
  source('DOID', { name: 'Human Disease Ontology' }),
];
const ANSWER = {
  sources: SOURCES,
  results: {
    class: results([
      classHit('NCIT', 'Melanoma', { descendantCount: 5 }),
      classHit('DOID', 'melanoma', { descendantCount: 2 }),
    ]),
  },
};

/** Whether focus, inside the picker's shadow root, is on this element. */
async function focused(locator: Locator): Promise<boolean> {
  return locator.evaluate((element) => {
    let active = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active === element;
  });
}

const node = (iri: string, termLabel: string, hasChildren: boolean) => ({
  termIri: `http://ncit/${iri}`,
  termLabel,
  hasChildren,
  descendantCount: hasChildren ? 1 : 0,
});

/** Neoplasm over Melanoma over two terms, the first of which has one of its own. */
async function stubTree(page: Page): Promise<void> {
  await stubHierarchy(page, (query) => {
    const iri = query.get('term_iri')!;
    const answer = { sourceAcronym: query.get('source_acronym'), termIri: iri, path: [], descendantCount: 3 };
    if (iri.endsWith('/Acral'))
      return { ...answer, termLabel: 'Acral Melanoma', children: [node('Toe', 'Toe Melanoma', false)], totalCount: 1 };
    if (iri.endsWith('/Neoplasm'))
      return { ...answer, termLabel: 'Neoplasm', children: [node('Melanoma', 'Melanoma', true)], totalCount: 1 };
    return {
      ...answer,
      termLabel: 'Melanoma',
      path: [{ termIri: 'http://ncit/Neoplasm', termLabel: 'Neoplasm' }],
      children: [node('Acral', 'Acral Melanoma', true), node('Nodular', 'Nodular Melanoma', false)],
      totalCount: 2,
    };
  });
}

async function openConstraints(page: Page, constraints: object[] = []): Promise<void> {
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await picker(page).evaluate((element, set) => Object.assign(element, { constraintSet: set }), {
    constraints,
    actions: [],
  });
}

/** Counts the events the picker emits, by name. */
async function counted(page: Page, ...names: string[]): Promise<() => Promise<Record<string, number>>> {
  await picker(page).evaluate((element, names) => {
    const counts: Record<string, number> = {};
    (window as unknown as { counts: object }).counts = counts;
    for (const name of names) {
      counts[name] = 0;
      element.addEventListener(name, () => (counts[name] += 1));
    }
  }, names);
  return () => page.evaluate(() => (window as unknown as { counts: Record<string, number> }).counts);
}

async function openFirst(page: Page): Promise<void> {
  await search(page, 'melanoma');
  await picker(page).locator('.rowhead').first().click();
  await picker(page).locator('.child').first().click();
  await expect(picker(page).locator('.offers .use').first()).toBeEnabled();
}

test('the tree takes one Tab stop, and the arrow keys reach, open and close its terms', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubTree(page);
  await openConstraints(page);
  await openFirst(page);
  const tree = picker(page).getByRole('tree', { name: 'Hierarchy', exact: true });
  const term = (name: string) => tree.getByRole('treeitem', { name, exact: true });
  await expect(tree.getByRole('treeitem')).toHaveCount(4);
  const stops = () =>
    tree.locator('button').evaluateAll((all) => all.filter((e) => (e as HTMLElement).tabIndex >= 0).length);
  expect(await stops()).toBe(1);

  // Tab arrives at the term the row is about, and leaves the tree at the next press.
  await expect(term('Melanoma')).toHaveAttribute('tabindex', '0');
  await term('Melanoma').focus();
  await page.keyboard.press('ArrowDown');
  expect(await focused(term('Acral Melanoma'))).toBe(true);
  // The row it is on does not clip its focus ring.
  const row = term('Acral Melanoma').locator('xpath=..');
  expect(await row.evaluate((element) => getComputedStyle(element).contentVisibility)).toBe('visible');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  expect(await focused(term('Neoplasm'))).toBe(true);
  await page.keyboard.press('End');
  expect(await focused(term('Nodular Melanoma'))).toBe(true);
  await page.keyboard.press('ArrowDown');
  expect(await focused(term('Nodular Melanoma'))).toBe(true);
  // Left steps out to the term above, and Right opens a closed term, then steps into it.
  await page.keyboard.press('ArrowLeft');
  expect(await focused(term('Melanoma'))).toBe(true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(term('Acral Melanoma')).toHaveAttribute('aria-expanded', 'true');
  await expect(term('Toe Melanoma')).toBeVisible();
  expect(await focused(term('Acral Melanoma'))).toBe(true);
  await page.keyboard.press('ArrowRight');
  expect(await focused(term('Toe Melanoma'))).toBe(true);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(term('Acral Melanoma')).toHaveAttribute('aria-expanded', 'false');
  await expect(term('Toe Melanoma')).toHaveCount(0);

  // The tree still has one stop, at the term focus left, and Tab goes on to the first button.
  expect(await stops()).toBe(1);
  await page.keyboard.press(tabKey(page));
  expect(await focused(picker(page).locator('.offers .use').first())).toBe(true);
  await page.keyboard.press(tabKey(page, 'Shift+Tab'));
  expect(await focused(term('Acral Melanoma'))).toBe(true);
});

test('Done waits once for a result that is open and not added', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubTree(page);
  await openConstraints(page);
  const counts = await counted(page, 'constraintsSelected');
  await openFirst(page);
  const notice = picker(page).locator('.open-notice');
  const done = picker(page).getByRole('button', { name: 'Done', exact: true });
  await expect(notice).toHaveCount(0);

  await done.click();
  const said = 'Melanoma (NCIT) is open but not added. Select it, or press Done again to finish without it.';
  await expect(notice).toHaveText(said);
  await expect(picker(page).locator('[role=status][aria-live], [aria-live]').filter({ hasText: said })).toHaveCount(1);
  expect(await counts()).toEqual({ constraintsSelected: 0 });

  // Adding it answers the question, and Done then finishes.
  await picker(page).getByRole('button', { name: 'Select term', exact: true }).click();
  await expect(notice).toHaveCount(0);
  await done.click();
  expect(await counts()).toEqual({ constraintsSelected: 1 });
});

test('a second Done finishes without the open result', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubTree(page);
  await openConstraints(page);
  const counts = await counted(page, 'constraintsSelected');
  await openFirst(page);
  const done = picker(page).getByRole('button', { name: 'Done', exact: true });
  await done.click();
  expect(await counts()).toEqual({ constraintsSelected: 0 });
  await done.click();
  expect(await counts()).toEqual({ constraintsSelected: 1 });
});

test('Try again repeats a search that failed, and only a failure offers it', async ({ page }) => {
  let failing = true;
  await page.route('**/search', (route) =>
    route.request().url().includes('/properties/')
      ? route.fulfill({ json: { totalCount: 0, request: { limit: 25, offset: 0 }, currentOffset: 0, items: [] } })
      : failing
        ? route.fulfill({ status: 503, json: { message: 'the index is being rebuilt' } })
        : route.fulfill({ json: { query: route.request().postDataJSON().query, ...ANSWER } }),
  );
  await openConstraints(page);
  const box = picker(page).locator('.search input');
  const again = picker(page).getByRole('button', { name: 'Try again', exact: true });
  await box.fill('melanoma');
  await expect(again).toBeVisible();
  failing = false;
  await again.click();
  await expect(picker(page).locator('.rowhead').first()).toBeVisible();
  await expect(picker(page).locator('.notice')).toHaveCount(0);
  // The button left with the notice, so focus is in the box whose search it repeated.
  expect(await focused(box)).toBe(true);
  // A query too short to ask is not a failure.
  await box.fill('me');
  await expect(picker(page).locator('.notice')).toContainText('Type at least 3 characters');
  await expect(again).toHaveCount(0);
});

const DOID = {
  sourceType: 'ontology',
  ontologyId: 'DOID',
  ontologyName: 'Human Disease Ontology',
  uri: 'http://doid',
  sourceSystem: 'bioportal',
};
const ASTHMAS = ['asthma', 'chronic asthma', 'extrinsic asthma'].map((label) => classHit('DOID', label));

async function openExclusions(page: Page, exclude: string[] = []): Promise<Locator> {
  await stubSearch(page, (body) =>
    (body as { query?: string }).query === 'asthma'
      ? { sources: SOURCES, results: { class: results(ASTHMAS) } }
      : { sources: SOURCES, results: { class: results([]), ontology: results([]) } },
  );
  await openConstraints(page, [{ ...DOID, ...(exclude.length ? { exclude } : {}) }]);
  await picker(page).locator('.constraint-toggle').first().click();
  return picker(page).getByRole('combobox', { name: 'Term to exclude' });
}

test('a term is excluded by its name, with the keyboard or the pointer', async ({ page }) => {
  const box = await openExclusions(page);
  const options = picker(page).getByRole('option');
  const list = picker(page).locator('.exclusion');
  await box.pressSequentially('asthma', { delay: 20 });
  await expect(options).toHaveCount(3);
  await expect(box).toHaveAttribute('aria-expanded', 'true');
  // Each is heard as its name and then its code, as two words.
  await expect(options.nth(1)).toHaveAccessibleName(/^chronic asthma \S/);
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');

  // The arrow keys move the highlight, and Enter excludes the highlighted term.
  await page.keyboard.press('ArrowDown');
  await expect(options.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(box).toHaveAttribute('aria-activedescendant', (await options.nth(1).getAttribute('id'))!);
  await page.keyboard.press('Enter');
  await expect(list).toHaveText([/chronic asthma/]);
  await expect(box).toHaveValue('');
  expect(await focused(box)).toBe(true);

  // The one already excluded is not offered again. A click chooses as Enter does.
  await box.pressSequentially('asthma', { delay: 20 });
  await expect(options).toHaveCount(2);
  await options.first().click();
  await expect(list).toHaveText([/chronic asthma/, /asthma/]);

  // Escape closes the list and leaves the picker open, with what was typed still in the box.
  const counts = await counted(page, 'cancelled', 'discardRequested');
  await box.pressSequentially('asthma', { delay: 20 });
  await expect(options).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(options).toHaveCount(0);
  await expect(box).toHaveValue('asthma');
  expect(await counts()).toEqual({ cancelled: 0, discardRequested: 0 });
});

test('the box stays in view as the terms above it add up', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 640 });
  const box = await openExclusions(page);
  await picker(page).evaluate((element) => {
    element.style.height = '560px';
  });
  const table = picker(page).locator('cetp-constraint-table');
  for (let i = 0; i < 6; i++) {
    await box.fill(`http://doid/${i}`);
    await page.keyboard.press('Enter');
    await expect(picker(page).locator('.exclusion')).toHaveCount(i + 1);
    await expect
      .poll(async () => {
        const [at, around] = [(await box.boundingBox())!, (await table.boundingBox())!];
        return at.y + at.height <= around.y + around.height + 0.5;
      })
      .toBe(true);
  }
});

test('a web address still excludes a term, and other text says what the box takes', async ({ page }) => {
  const box = await openExclusions(page);
  const list = picker(page).locator('.exclusion');
  await box.fill('http://doid/fever');
  await page.keyboard.press('Enter');
  await expect(list).toHaveText([/http:\/\/doid\/fever/]);
  await box.fill('no such term');
  await page.keyboard.press('Enter');
  await expect(picker(page).locator('.exclusion-error')).toHaveText(
    'Choose a term from the list, or enter its web address.',
  );
  await expect(list).toHaveCount(1);
});

test("the list of terms to exclude hangs from its box, over the picker's own scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const box = await openExclusions(page);
  await box.pressSequentially('asthma', { delay: 20 });
  const popup = picker(page).getByRole('listbox', { name: 'Term to exclude' });
  await expect(popup).toBeVisible();
  const [under, over] = [(await box.boundingBox())!, (await popup.boundingBox())!];
  expect(over.x).toBeCloseTo(under.x, 0);
  expect(over.width).toBeCloseTo(under.width, 0);
  expect(over.y).toBeGreaterThanOrEqual(under.y + under.height);
  expect(over.y - under.y - under.height).toBeLessThanOrEqual(8);
  // Nothing covers an option.
  const last = picker(page).getByRole('option').last();
  expect(
    await last.evaluate((element) => {
      const at = element.getBoundingClientRect();
      const top = (element.getRootNode() as ShadowRoot).elementFromPoint(at.x + at.width / 2, at.y + at.height / 2);
      return element.contains(top);
    }),
  ).toBe(true);
});

test('on a narrow page the code of a long name stands under it', async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 760 });
  const box = await openExclusions(page);
  await box.pressSequentially('asthma', { delay: 20 });
  const boxes = async (option: Locator) =>
    Promise.all(
      ['.suggestion-name', '.exclusion-code'].map(async (part) => (await option.locator(part).boundingBox())!),
    );
  const [short, shortCode] = await boxes(picker(page).getByRole('option').first());
  expect(shortCode.x).toBeGreaterThanOrEqual(short.x + short.width);
  const [long, longCode] = await boxes(picker(page).getByRole('option').last());
  expect(longCode.y).toBeGreaterThanOrEqual(long.y + long.height - 1);
});

test('in a short dialog the constraint list gives way, and an opened result keeps its buttons in view', async ({
  page,
}) => {
  await stubSearch(page, () => ANSWER);
  await stubTree(page);
  await page.setViewportSize({ width: 1000, height: 640 });
  await openConstraints(
    page,
    Array.from({ length: 12 }, (_, index) => ({
      sourceType: 'ontology',
      ontologyId: `ONT${index}`,
      ontologyName: `Ontology ${index}`,
      uri: `urn:ont${index}`,
    })),
  );
  // The host's dialog has a fixed height, and the picker fills it.
  await picker(page).evaluate((element) => {
    element.style.height = '560px';
  });
  await openFirst(page);
  const footer = picker(page).locator('footer.actions');
  const box = async (locator: Locator) => (await locator.boundingBox())!;
  await expect
    .poll(async () => {
      const buttons = await box(picker(page).locator('.offers'));
      return buttons.y + buttons.height <= (await box(footer)).y;
    })
    .toBe(true);
  const row = await box(picker(page).locator('.child.marked'));
  expect(row.y).toBeGreaterThanOrEqual((await box(picker(page).locator('.results'))).y - 1);
  // The list still shows its first rows, and scrolls to the others.
  const table = picker(page).locator('cetp-constraint-table');
  expect((await box(table)).height).toBeGreaterThanOrEqual(149);
  expect((await box(table)).height).toBeLessThanOrEqual(212);
  // A constraint added at the end of the list scrolls into its part of the dialog.
  await picker(page).locator('.offers .use').first().click();
  const added = picker(page).locator('.constraint-toggle').last();
  await expect(added).toContainText('Melanoma');
  await expect
    .poll(async () => {
      const [at, around] = [await box(added), await box(table)];
      return at.y >= around.y && at.y + at.height <= around.y + around.height;
    })
    .toBe(true);
  // Only the picker's own boxes moved.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('a property opened low in a short dialog scrolls up until its button shows', async ({ page }) => {
  const property = (index: number) => ({
    sourceSystem: 'bioportal',
    sourceAcronym: `P${index}`,
    sourceName: `Ontology ${index}`,
    versionId: 'current',
    property: {
      iri: `http://p${index}/has`,
      label: 'has diagnosis',
      kind: 'object',
      obsolete: false,
      hasChildren: false,
    },
  });
  const items = Array.from({ length: 8 }, (_, index) => property(index));
  await page.route('**/properties/search', (route) =>
    route.fulfill({ json: { totalCount: 8, request: { limit: 25, offset: 0 }, currentOffset: 0, items } }),
  );
  await page.route('**/properties/versions?*', (route) => route.fulfill({ json: [] }));
  await page.route('**/properties/hierarchy?*', (route) => {
    const query = new URL(route.request().url()).searchParams;
    const { sourceAcronym, versionId, property } = items.find(
      (item) => item.property.iri === query.get('property_iri'),
    )!;
    const selected = { sourceAcronym, versionId, property: { ...property, parents: [], literals: [] } };
    return route.fulfill({ json: { selected, ancestors: [], children: [], currentOffset: 0 } });
  });
  await page.setViewportSize({ width: 1000, height: 640 });
  await openConstraints(page);
  await picker(page).evaluate((element) => {
    Object.assign(element, { termTypes: ['property'], maximumTerms: 1 });
    element.style.height = '480px';
  });
  await search(page, 'has diagnosis');
  await picker(page).locator('.rowhead').first().click();
  await picker(page).locator('.child').last().click();
  const select = picker(page).locator('cetp-property-detail .use');
  await expect(select).toBeEnabled();
  await expect
    .poll(async () => {
      const [at, footer] = [
        (await select.boundingBox())!,
        (await picker(page).locator('footer.actions').boundingBox())!,
      ];
      return at.y + at.height <= footer.y;
    })
    .toBe(true);
});

test('Escape on edits that are not applied asks the host whether they may go, and Cancel discards them', async ({
  page,
}) => {
  await openExclusions(page);
  const counts = await counted(page, 'cancelled', 'discardRequested');
  const toggle = picker(page).locator('.constraint-toggle').first();
  // The first Escape closes the open details, and the next is about the picker.
  await toggle.focus();
  await page.keyboard.press('Escape');
  await picker(page).getByRole('button', { name: 'Remove constraint 1', exact: true }).click();
  await expect(picker(page)).toHaveAttribute('cetp-pending', '');
  await page.keyboard.press('Escape');
  expect(await counts()).toEqual({ cancelled: 0, discardRequested: 1 });
  await picker(page).getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await counts()).toEqual({ cancelled: 1, discardRequested: 1 });
});

for (const [subject, kinds, words] of [
  [undefined, ['class'], ['Constraints', 'Constraint', 'No constraints']],
  ['types', ['class'], ['Selected types', 'Type', 'No types selected.', 'Find types']],
  [undefined, ['property'], ['Selected properties', 'Property', 'No property selected.', 'Find properties']],
] as const)
  test(`a picker of ${subject ?? kinds[0]} speaks of what it chooses`, async ({ page }) => {
    await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
    await openConstraints(page);
    await picker(page).evaluate(
      (element, given) => Object.assign(element, { subject: given.subject, termTypes: given.kinds }),
      { subject, kinds },
    );
    const [heading, column, empty, find] = words;
    await expect(picker(page).getByRole('heading', { level: 2 }).first()).toHaveText(heading);
    await expect(picker(page).getByRole('columnheader').first()).toHaveText(column);
    await expect(picker(page).locator('cetp-constraint-table')).toContainText(empty);
    if (find) await expect(picker(page).getByRole('searchbox', { name: find, exact: true })).toBeVisible();
    // The policy on retired terms is about a field's constraints alone.
    await picker(page).evaluate((element, constraint) => {
      Object.assign(element, { constraintSet: { constraints: [constraint], actions: [] } });
    }, DOID);
    await expect(picker(page).locator('.constraint-toggle')).toHaveCount(1);
    await expect(picker(page).getByRole('checkbox')).toHaveCount(heading === 'Constraints' ? 1 : 0);
  });

test('a picker of one term keeps its place while a result is open', async ({ page }) => {
  await stubSearch(page, () => ANSWER);
  await stubTree(page);
  await openPicker(page);
  await openFirst(page);
  // It has no table and no Done, so it has nothing to wait for.
  await expect(picker(page).getByRole('button', { name: 'Done', exact: true })).toHaveCount(0);
  await expect(picker(page).locator('cetp-constraint-table')).toHaveCount(0);
});
