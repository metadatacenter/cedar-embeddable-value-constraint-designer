import { Locator, Page, expect, test } from '@playwright/test';
import { classHit, ontologyHit, results, search, source, stubHierarchy, stubSearch } from './support';

/**
 * The structure the picker draws, stated where a reader who cannot see it can find it.
 *
 * A tree's depth is drawn as an indent, a section's caption as a heading and a column's name above
 * the column. Each is also exposed as a level, a heading or a name, without a new role that would
 * change how the keyboard moves.
 */

const picker = (page: Page) => page.locator('cedar-embeddable-term-picker');

/** Each entry's level, its place among its siblings and how many siblings it has. */
async function places(entries: Locator): Promise<string[]> {
  return entries.evaluateAll((items) =>
    items.map((item) =>
      ['aria-level', 'aria-posinset', 'aria-setsize'].map((name) => item.getAttribute(name) ?? '-').join(' '),
    ),
  );
}

// The existing hierarchy spacing is 0.9rem per level, independent of the component's font size.
// Check both a normal page root and the small root commonly used by embedding applications.
async function indentation(page: Page, entries: Locator): Promise<void> {
  for (const rootSize of [16, 10]) {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
    }, rootSize);
    await picker(page).evaluate((host) => (host as HTMLElement).style.setProperty('--cetp-font-size', '16px'));
    const drawn = await entries.evaluateAll((items) =>
      items.map((item) => ({
        level: Number(item.getAttribute('aria-level')),
        indent: parseFloat(getComputedStyle(item).paddingLeft),
      })),
    );
    for (const row of drawn) expect(row.indent).toBeCloseTo((row.level - 1) * 0.9 * rootSize, 3);
  }
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await picker(page).evaluate((host) => (host as HTMLElement).style.removeProperty('--cetp-font-size'));
}

/** A term's own subtree, keyed by the IRI asked about, so opening a node draws different children. */
const SUBTREES: Readonly<Record<string, object>> = {
  'http://ncit/Melanoma': {
    termLabel: 'Melanoma',
    path: [
      { termIri: 'http://ncit/Neoplasm', termLabel: 'Neoplasm' },
      { termIri: 'http://ncit/Melanocytic', termLabel: 'Melanocytic Neoplasm' },
    ],
    children: [
      { termIri: 'http://ncit/Acral', termLabel: 'Acral Melanoma', hasChildren: true, descendantCount: 3 },
      { termIri: 'http://ncit/Nodular', termLabel: 'Nodular Melanoma', hasChildren: false, descendantCount: 0 },
      { termIri: 'http://ncit/Ocular', termLabel: 'Ocular Melanoma', hasChildren: false, descendantCount: 0 },
    ],
    totalCount: 3,
  },
  // Two of the node's five children, so the set is the five it reports rather than the two drawn.
  'http://ncit/Acral': {
    termLabel: 'Acral Melanoma',
    path: [],
    children: [
      { termIri: 'http://ncit/AcralA', termLabel: 'Acral A', hasChildren: false, descendantCount: 0 },
      { termIri: 'http://ncit/AcralB', termLabel: 'Acral B', hasChildren: false, descendantCount: 0 },
    ],
    totalCount: 5,
  },
};

async function openTree(page: Page): Promise<void> {
  await stubSearch(page, () => ({
    sources: [source('NCIT', { name: 'National Cancer Institute Thesaurus' })],
    results: { class: results([classHit('NCIT', 'Melanoma', { descendantCount: 5 })], { distinctLabelCount: 1 }) },
  }));
  await stubHierarchy(page, (query) => {
    const iri = query.get('term_iri')!;
    return { sourceAcronym: 'NCIT', termIri: iri, descendantCount: 5, ...SUBTREES[iri] };
  });
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await picker(page).locator('.rowhead').first().click();
  await picker(page).locator('.child').first().click();
  await expect(picker(page).locator('.tree .node')).toHaveCount(6);
}

test("a term's tree states each entry's level, its place among its siblings and their number", async ({ page }) => {
  await openTree(page);
  const tree = picker(page).getByRole('list', { name: 'Hierarchy', exact: true });
  const entries = tree.locator('.node');
  await expect(entries).toHaveText(
    ['Neoplasm', 'Melanocytic Neoplasm', 'Melanoma', 'Acral Melanoma', 'Nodular Melanoma', 'Ocular Melanoma'].map(
      (label) => new RegExp(label),
    ),
  );
  // The path is one entry a level, and the term's three children are the fourth level.
  expect(await places(entries)).toEqual(['1 1 1', '2 1 1', '3 1 1', '4 1 3', '4 2 3', '4 3 3']);
  await indentation(page, entries);
  // The levels are the accessible ones, not only attributes.
  await expect(tree.getByRole('listitem', { level: 4 })).toHaveCount(3);
  await expect(tree.getByRole('listitem', { level: 3 })).toHaveText(/Melanoma/);

  // An opened node's children are a level further down. It shows two of the five it reports.
  await picker(page).getByRole('button', { name: 'Expand Acral Melanoma' }).click();
  await expect(entries).toHaveCount(8);
  await expect(entries.nth(4)).toHaveText(/Acral A/);
  await expect(entries.nth(3)).toContainText('2 of 5');
  expect(await places(entries)).toEqual(['1 1 1', '2 1 1', '3 1 1', '4 1 3', '5 1 5', '5 2 5', '4 2 3', '4 3 3']);
  await indentation(page, entries);
});

test("a property's tree states its parents, the property and its children at their levels", async ({ page }) => {
  await stubSearch(page, () => ({ sources: [], results: { class: results([]) } }));
  const property = (iri: string, label: string, parents: string[] = []) => ({
    iri,
    kind: 'object',
    label,
    obsolete: false,
    parents,
    literals: [],
  });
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
                  versionId: 'ro-v1',
                  property: { ...property('urn:part', 'part of'), hasChildren: true },
                },
              ],
      },
    }),
  );
  await page.route('**/properties/versions?*', (route) => route.fulfill({ json: [] }));
  // Fifty children, a page, so whether there are more is not known until the next is read.
  const children = (from: number, count: number) =>
    Array.from({ length: count }, (_, index) => ({
      ...property(`urn:sub${from + index}`, `sub part ${from + index}`, ['urn:part']),
      hasChildren: false,
    }));
  await page.route('**/properties/hierarchy?*', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0);
    return route.fulfill({
      json: {
        selected: {
          sourceAcronym: 'RO',
          versionId: 'ro-v1',
          property: property('urn:part', 'part of', ['urn:related', 'urn:overlaps']),
        },
        ancestors: [property('urn:related', 'related to'), property('urn:overlaps', 'overlaps')],
        children: offset ? children(50, 2) : children(0, 50),
        currentOffset: offset,
      },
    });
  });
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await picker(page).evaluate((element) => Object.assign(element, { termTypes: ['property'] }));
  // The host starts with a different query, and this fixture also answers it.
  // Keep that old answer present so setup cannot accidentally rely on an empty list.
  await expect(picker(page).getByRole('button', { name: /part of.*in 1 ontology/ })).toBeVisible();
  // Rows deliberately remain visible during the debounce. Wait for this query's
  // answer before opening its tree, or the arriving answer closes the old tree.
  await search(page, 'part');
  await picker(page)
    .getByRole('button', { name: /part of.*in 1 ontology/ })
    .click();
  await picker(page)
    .getByRole('button', { name: /^part of in RO/ })
    .click();
  const tree = picker(page).getByRole('list', { name: 'Property hierarchy', exact: true });
  const entries = tree.locator('.node');
  await expect(entries).toHaveCount(53);
  const drawn = await places(entries);
  // Two parents, then the property under them, then its children, whose number is not yet known.
  expect(drawn.slice(0, 4)).toEqual(['1 1 2', '1 2 2', '2 1 1', '3 1 -1']);
  expect(drawn.at(-1)).toEqual('3 50 -1');
  await indentation(page, entries);

  // The next page is short, so the set ends with it.
  await picker(page).getByRole('button', { name: 'More children', exact: true }).click();
  await expect(entries).toHaveCount(55);
  const read = await places(entries);
  expect(read.slice(3, 4)).toEqual(['3 1 52']);
  expect(read.at(-1)).toEqual('3 52 52');
  await expect(tree.getByRole('listitem', { level: 3 })).toHaveCount(52);
  await indentation(page, entries);
});

test("the bar's two captions are headings, and the search's still names its field", async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [source('NCIT', { name: 'National Cancer Institute Thesaurus' })],
    results: { class: results([classHit('NCIT', 'Melanoma')], { distinctLabelCount: 1 }) },
  }));
  await stubHierarchy(page, () => null);
  await page.goto('/?mode=constraint');
  await picker(page).locator('.picker').waitFor();
  const headings = picker(page).getByRole('heading', { level: 2 });
  // Nothing is selected yet, so the selection's heading is not there to be found.
  await expect(headings).toHaveText(['Find terms']);
  await expect(picker(page).getByRole('searchbox', { name: 'Find terms', exact: true })).toBeVisible();

  await search(page, 'melanoma');
  await picker(page).locator('.rowhead').first().click();
  await expect(headings).toHaveText(['Find terms', 'Term details']);

  // In the table mode the table's heading is the same level as the bar's.
  await picker(page).evaluate((element) => element.setAttribute('selection-mode', 'constraints'));
  await expect(headings).toHaveText(['Constraints', 'Find terms, branches, or ontologies']);
  await expect(headings.first()).toHaveJSProperty('tagName', 'H2');

  await picker(page).evaluate((element) => element.setAttribute('language', 'hu'));
  await expect(
    picker(page).getByRole('searchbox', { name: 'Fogalmak, ágak vagy ontológiák keresése', exact: true }),
  ).toBeVisible();
  await expect(headings.nth(1)).toHaveText('Fogalmak, ágak vagy ontológiák keresése');
});

test("the history's head names its list, and each release's date and hash", async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [
      source('NCIT', {
        name: 'National Cancer Institute Thesaurus',
        versionCount: 2,
        declaredVersion: '26.07d',
        versions: [
          { id: 'hash-c-0123456789abcdef', effectiveDate: '2026-07-01', declaredVersion: '26.07d' },
          { id: 'hash-b-0123456789abcdef', declaredVersion: '26.06e' },
        ],
      }),
    ],
    results: { class: results([classHit('NCIT', 'Melanoma')], { distinctLabelCount: 1 }) },
  }));
  await stubHierarchy(page, () => null);
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await picker(page).locator('.rowhead').first().click();
  await picker(page).locator('button.of').first().click();
  const releases = picker(page).getByRole('list', { name: '2 releases, newest first', exact: true });
  await expect(releases.getByRole('button')).toHaveCount(2);
  const [latest, earlier] = [releases.getByRole('button').first(), releases.getByRole('button').nth(1)];
  await expect(latest).toHaveAccessibleDescription(
    'Source BioPortal, Effective date 2026-07-01, Content hash hash-c-01234',
  );
  // A release with no date is described by its source and hash.
  await expect(earlier).toHaveAccessibleDescription('Source BioPortal, Content hash hash-b-01234');
  // The name is still the text the button shows.
  await expect(latest).toHaveAccessibleName(/^26\.07d\s*BioPortal\s*2026-07-01\s*hash-c-01234\s*latest$/);

  await picker(page).evaluate((element) => element.setAttribute('language', 'hu'));
  const inHungarian = picker(page).getByRole('list', { name: '2 kiadás, a legújabb elöl', exact: true });
  await expect(inHungarian.getByRole('button').first()).toHaveAccessibleDescription(
    'Forrás BioPortal, Hatálybalépés dátuma 2026-07-01, Tartalmi hash hash-c-01234',
  );
});

test("the narrowing panel's head names its group of boxes, and its column each box's count", async ({ page }) => {
  await stubSearch(page, () => ({
    sources: [
      source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
      source('MELO', { name: 'Melanoma Ontology' }),
    ],
    results: {
      class: results([classHit('NCIT', 'Melanoma')], { distinctLabelCount: 1 }),
      ontology: results([ontologyHit('MELO', 38, true), ontologyHit('NCIT', 950, false)]),
    },
  }));
  await page.goto('/?mode=constraints');
  await picker(page).locator('.picker').waitFor();
  await search(page, 'melanoma');
  await picker(page).locator('.filter-chip > button').first().click();
  const group = picker(page).getByRole('group', { name: '2 ontologies', exact: true });
  await expect(group.getByRole('checkbox')).toHaveCount(2);
  await expect(group.getByRole('checkbox').first()).toHaveAccessibleName(
    'MELO Melanoma Ontology 38 Terms matching “melanoma”',
  );
  await expect(group.getByRole('checkbox').nth(1)).toHaveAccessibleName(
    'NCIT National Cancer Institute Thesaurus 950 Terms matching “melanoma”',
  );

  await picker(page).evaluate((element) => element.setAttribute('language', 'hu'));
  const inHungarian = picker(page).getByRole('group', { name: '2 ontológia', exact: true });
  await expect(inHungarian.getByRole('checkbox').first()).toHaveAccessibleName(
    'MELO Melanoma Ontology 38 „melanoma” keresésnek megfelelő fogalmak',
  );
});
