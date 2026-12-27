import { Locator, expect, test } from '@playwright/test';
import {
  branchHit,
  classHit,
  ontologyHit,
  openPicker,
  pageOf,
  results,
  search,
  SearchBody,
  source,
  stubHierarchy,
  stubSearch,
} from './support';

/**
 * What the picker does with an answer.
 *
 * Each of these is a failure that was found by hand and by nothing else. They are written as the
 * question an author would ask — can I tell these two rows apart, does the count mean what it says
 * — rather than as assertions about markup, so a rewrite of the markup that keeps the behaviour
 * keeps them passing.
 */

const MELANOMA_TERMS = [
  classHit('NCIT', 'Melanoma', {
    descendantCount: 321,
    under: 'Melanocytic Neoplasm',
    names: [{ label: 'Cutaneous melanoma' }, { label: 'mélanome', language: 'fr' }],
  }),
  classHit('DOID', 'melanoma', {
    descendantCount: 31,
    definition:
      'A cell type cancer that has_material_basis_in abnormally proliferating cells derived from melanocytes.',
  }),
  classHit('OCHV', '6188', { matched: { label: 'HIV disease', language: 'en' } }),
];

const MELANOMA = {
  sources: [
    source('NCIT', {
      name: 'National Cancer Institute Thesaurus',
      versionCount: 3,
      declaredVersion: '26.07d',
      iri: 'http://ncit.example/ncit.owl',
    }),
    source('DOID', { name: 'Human Disease Ontology', versionCount: 15, declaredVersion: '2026-06-30' }),
    source('OCHV', { name: 'Ontology of Consumer Health Vocabulary', versionCount: 1 }),
    source('MELO', { name: 'Melanoma Ontology' }),
    source('GONE', { served: 'unavailable', reason: 'sourceUnknown' }),
  ],
  results: {
    class: results(MELANOMA_TERMS, { totalCount: 5439, distinctLabelCount: 2552 }),
    branch: results(
      [
        branchHit('RH-MESH', 'Melanoma', 'Neuroendocrine Tumors', 13),
        branchHit('RH-MESH', 'Melanoma', 'Nevi and Melanomas', 13),
        branchHit('NCIT', 'Melanoma', 'Melanocytic Neoplasm', 321),
      ],
      { totalCount: 3, distinctLabelCount: 1 },
    ),
    ontology: results([ontologyHit('MELO', 38, true), ontologyHit('NCIT', 950, false)]),
    valueSet: results([]),
  },
};

test('a tab does not claim nothing matched while it is still asking', async ({ page }) => {
  // An answer that takes its time is the case this exists for: the empty state is a claim about the
  // answer, and there is no answer yet.
  await stubSearch(page, () => MELANOMA);
  await page.route('**/search', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.fallback();
  });
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker input').fill('melanoma');

  await expect(page.locator('cedar-embeddable-term-picker .working')).toBeVisible();
  await expect(page.locator('cedar-embeddable-term-picker')).not.toContainText('No terms match');
  await expect(page.locator('cedar-embeddable-term-picker .rowhead').first()).toBeVisible();
});

test('a tab counts what the author will see, not what matched', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');

  // 2,552 labels, not 5,439 hits: the hit count saturates on every query worth typing.
  await expect(page.locator('cedar-embeddable-term-picker .tab').first()).toContainText('2,552');
  await expect(page.locator('cedar-embeddable-term-picker .tab').first()).not.toContainText('5,439');
});

test('a source the host pins is searched at its release, not at latest', async ({ page }) => {
  const pin = { sourceSystem: 'bioportal', sourceAcronym: 'DOID', version: { id: 'hash-2025' } };
  // Only a request that names the pinned release is answered with rows. A search sent at latest
  // reads another release, and here it finds nothing.
  const pinned = (body: SearchBody) =>
    body.sources?.length === 1 &&
    body.sources[0].sourceSystem === pin.sourceSystem &&
    body.sources[0].sourceAcronym === pin.sourceAcronym &&
    typeof body.sources[0].version === 'object' &&
    body.sources[0].version.id === pin.version.id;
  const recorded = await stubSearch(page, (body) =>
    pinned(body)
      ? {
          sources: [source('DOID', { name: 'Human Disease Ontology' })],
          results: { class: results([classHit('DOID', 'melanoma')]) },
        }
      : { sources: [], results: { class: results([]) } },
  );
  // Start below the corpus-wide query minimum, so the demo host cannot search or
  // paginate before this test supplies its pinned sources. Keep every request recorded.
  await page.route(
    (url) => url.pathname === '/',
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace('query="disease"', 'query="d"');
      await route.fulfill({ response, body });
    },
  );
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker').evaluate(
    (element, sources) => {
      Object.assign(element, { sources });
    },
    [pin],
  );
  await search(page, 'melanoma');

  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toHaveCount(1);
  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toContainText('melanoma');
  const bodies = recorded.bodies as SearchBody[];
  expect(bodies.length).toBeGreaterThan(0);
  expect(bodies.filter((body) => !pinned(body))).toEqual([]);
});

test('identical labels fold into one row, counting the ontologies that offer it', async ({ page }) => {
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      class: results([classHit('NCIT', 'Melanoma'), classHit('DOID', 'Melanoma'), classHit('OCHV', 'Distinct')], {
        totalCount: 3,
        distinctLabelCount: 2,
      }),
    },
  }));
  await openPicker(page);
  await search(page, 'melanoma');

  const rows = page.locator('cedar-embeddable-term-picker .rowhead');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('in 2 ontologies');

  // The ontologies are inside, where an author can tell them apart and choose one.
  await rows.first().click();
  await expect(page.locator('cedar-embeddable-term-picker .child')).toHaveCount(2);
  await expect(page.locator('cedar-embeddable-term-picker .child').first()).toContainText('NCIT');
});

test('rows of one ontology that share a parent are told apart by their identifiers', async ({ page }) => {
  // GENEPIO imports "disease" from three upstream vocabularies and files all three under
  // "disposition", so the parent — what a repeated row usually says to distinguish itself — is the
  // same on all three and they read identically down to the release.
  const imported = (iri: string) => ({
    type: 'class',
    sourceSystem: 'bioportal',
    sourceAcronym: 'GENEPIO',
    termIri: iri,
    termType: 'class',
    termLabel: 'disease',
    obsolete: false,
    hasChildren: true,
    descendantCount: 44,
    matchType: 'termLabel',
    path: [{ termIri: 'http://purl.obolibrary.org/obo/BFO_0000016', termLabel: 'disposition' }],
  });
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      class: results(
        [
          imported('http://purl.obolibrary.org/obo/DOID_4'),
          imported('http://purl.obolibrary.org/obo/MONDO_0000001'),
          imported('http://purl.obolibrary.org/obo/OGMS_0000031'),
        ],
        { totalCount: 3, distinctLabelCount: 1 },
      ),
    },
  }));
  await openPicker(page);
  await search(page, 'disease');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();

  // Not the parent, which says the same thing three times, but the identifier, which is the whole
  // of what differs — and is how an OBO term is cited.
  const rows = page.locator('cedar-embeddable-term-picker .child .under');
  await expect(rows).toHaveText(['· DOID:4', '· MONDO:0000001', '· OGMS:0000031']);
  await expect(page.locator('cedar-embeddable-term-picker .child').first()).not.toContainText('disposition');
});

test('a row whose label is a bare code leads with the name that matched', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');

  // OCHV labels a concept 6188 and keeps "HIV disease" as a synonym. 6188 is not a name.
  const coded = page.locator('cedar-embeddable-term-picker .rowhead', { hasText: '6188' });
  await expect(coded).toContainText('HIV disease');
  await expect(coded.locator('.title')).toHaveText('HIV disease');
});

test('branches fold across and within ontologies, and open onto their parents', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .tab').nth(1).click();

  // Three branches in two ontologies, folded to one row: RH-MESH places one concept twice.
  const row = page.locator('cedar-embeddable-term-picker .rowhead');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('in 2 ontologies');
  await expect(row).toContainText('3 branches in 2 ontologies');

  await row.click();
  const children = page.locator('cedar-embeddable-term-picker .child');
  await expect(children).toHaveCount(3);

  // Two of them are RH-MESH placing one concept at two points in its own tree, so those two — and
  // only those two — name the step above them. A row with no twin says nothing about the hierarchy.
  await expect(children.nth(0)).toContainText('under Neuroendocrine Tumors');
  await expect(children.nth(1)).toContainText('under Nevi and Melanomas');
  await expect(children.nth(2)).not.toContainText('under');
  await stubHierarchy(page, (query) => ({
    sourceAcronym: query.get('source_acronym'),
    termIri: query.get('term_iri'),
    termLabel: 'Melanoma',
    path: [{ termIri: 'http://rh-mesh/parent', termLabel: 'Neuroendocrine Tumors' }],
    totalCount: 0,
    descendantCount: 13,
  }));
  await children.nth(0).click();
  await expect(page.locator('cedar-embeddable-term-picker .tree .node').first()).toContainText('Neuroendocrine Tumors');
});

test('an ontology row shows what the query matched, or nothing but its count', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .tab').nth(2).click();

  // A vocabulary named for the query says so by marking the part of the name that matched. NCIT is
  // here because its terms matched, and its count is the whole of the reason.
  const rows = page.locator('cedar-embeddable-term-picker .row.oneline');
  await expect(rows.filter({ hasText: 'MELO' }).locator('mark')).toHaveText('Melanoma');
  await expect(rows.filter({ hasText: 'NCIT' })).toContainText('950 matching terms');
  await expect(rows.filter({ hasText: 'NCIT' }).locator('mark')).toHaveCount(0);
});

test('an ontology row states its count as plain muted text, not as a warning', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .tab').nth(2).click();

  // The count once shared the rule that marks a superseded pin, so every count on the ontology and
  // value-set tabs read as a warning. Both roles are resolved inside the picker, so the comparison
  // follows whatever a host has set them to.
  const count = page
    .locator('cedar-embeddable-term-picker .row.oneline')
    .filter({ hasText: 'NCIT' })
    .locator(':scope > .meta.inline');
  await expect(count).toContainText('950 matching terms');
  const drawn = await count.evaluate((element) => {
    const role = (property: string) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${property})`;
      element.parentElement!.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const style = getComputedStyle(element);
    return {
      color: style.color,
      fontStyle: style.fontStyle,
      muted: role('--cedar-text-muted'),
      warning: role('--cedar-status-warning-text'),
    };
  });
  expect(drawn.muted).not.toBe(drawn.warning);
  expect(drawn.color).toBe(drawn.muted);
  expect(drawn.fontStyle).toBe('normal');
});

test('every result row is one line', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');

  // A branch row once set its descendant count at heading scale and stood three times as tall as
  // its neighbours. The invariant is one line each, not identical heights: a row carrying a chip is
  // legitimately a few pixels taller than one that does not.
  const termRow = await page.locator('cedar-embeddable-term-picker .rowhead').first().boundingBox();
  await page.locator('cedar-embeddable-term-picker .tab').nth(1).click();
  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toHaveCount(1);
  const branchRow = await page.locator('cedar-embeddable-term-picker .rowhead').boundingBox();
  await page.locator('cedar-embeddable-term-picker .tab').nth(2).click();
  const ontologyRow = await page.locator('cedar-embeddable-term-picker .row.oneline').first().boundingBox();

  // One line is about 26px at CEDAR's 14px body; a row carrying buttons runs a few pixels taller.
  // Measured 2026-08-14: terms 26, branches 26, ontologies 31.
  const heights = [termRow!.height, branchRow!.height, ontologyRow!.height];
  for (const height of heights) {
    expect(height).toBeLessThan(36);
  }
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(8);
});

test('a host can re-point the contract, and nothing else', async ({ page }) => {
  // Its own fixture: this needs a row carrying a chip, and the only matched label in MELANOMA
  // belongs to the coded row, where the chip is deliberately suppressed.
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      class: results([classHit('NCIT', 'Melanoma', { matched: { label: 'malignant melanoma', language: 'en' } })], {
        distinctLabelCount: 1,
      }),
    },
  }));
  await openPicker(page);
  await page.addStyleTag({
    content: `cedar-embeddable-term-picker {
      --cetp-color-primary: rgb(128, 0, 128);
      --cetp-color-text: rgb(17, 17, 17);
      --cetp-font-size: 16px;
    }`,
  });
  await search(page, 'melanoma');

  // A value set on the element is the one used, so the component's values are defaults rather than a floor.
  const picker = page.locator('cedar-embeddable-term-picker');
  await expect(picker).toHaveCSS('color', 'rgb(17, 17, 17)');
  await expect(picker).toHaveCSS('font-size', '16px');

  // The brand reaches what carries it, and the tint is derived from it rather than left behind.
  await expect(page.locator('cedar-embeddable-term-picker .tab.active')).toHaveCSS(
    'border-bottom-color',
    'rgb(128, 0, 128)',
  );
  const chip = await page
    .locator('cedar-embeddable-term-picker .chip')
    .first()
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(chip).not.toBe('rgb(255, 255, 255)');

  // The type scale moves with the base rather than being pinned beside it.
  const small = await page
    .locator('cedar-embeddable-term-picker .badge')
    .first()
    .evaluate((element) => getComputedStyle(element).fontSize);
  expect(small).toBe('14px');

  // And what is not in the contract stays out of reach: a host cannot re-point the geometry.
  await page.addStyleTag({ content: 'cedar-embeddable-term-picker { --cetp-row-padding: 40px; }' });
  const rowHeight = (await page.locator('cedar-embeddable-term-picker .rowhead').first().boundingBox())!.height;
  expect(rowHeight).toBeLessThan(40);
});

test("a theme an ancestor declares reaches the picker, and the element's own value wins over it", async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await page.addStyleTag({
    content: `body { --cetp-color-primary: rgb(128, 0, 128); --cetp-color-text: rgb(17, 17, 17); }`,
  });
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await expect(picker).toHaveCSS('color', 'rgb(17, 17, 17)');
  await expect(picker.locator('.tab.active')).toHaveCSS('border-bottom-color', 'rgb(128, 0, 128)');
  await page.addStyleTag({ content: 'cedar-embeddable-term-picker { --cetp-color-text: rgb(34, 34, 34); }' });
  await expect(picker).toHaveCSS('color', 'rgb(34, 34, 34)');
});

test('escape leaves the picker and keeps the query typed into it', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  const cancelled: number[] = [];
  await page.exposeFunction('recordCancel', () => cancelled.push(1));
  await page.evaluate(() =>
    document
      .querySelector('cedar-embeddable-term-picker')!
      .addEventListener('cancelled', () => (window as unknown as { recordCancel: () => void }).recordCancel()),
  );
  // Chromium and Firefox erase a search field's text on Escape unless the picker prevents it.
  const field = page.locator('cedar-embeddable-term-picker input[type=search]');
  await field.fill('melanoma');
  await field.press('Escape');
  expect(cancelled).toHaveLength(1);
  await expect(field).toHaveValue('melanoma');
});

test('a source that could not be searched is announced, not silently absent', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');

  // Its absence would otherwise read as the ontology having no matches.
  await expect(page.locator('cedar-embeddable-term-picker .notice')).toContainText('GONE');
  await expect(page.locator('cedar-embeddable-term-picker .notice')).toContainText('sourceUnknown');
});

test('a long label folds from the middle, keeping both ends', async ({ page }) => {
  const long =
    'Have you been diagnosed with melanoma in the past - skin cancer, arising in melanocytes, ' +
    'skin cells that make skin pigment:Find:Pt:^Patient:Ord:PhenX';
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: { ...MELANOMA.results, class: results([classHit('LOINC', long)], { distinctLabelCount: 1 }) },
  }));
  await openPicker(page);
  await search(page, 'melanoma');

  const title = page.locator('cedar-embeddable-term-picker .rowhead .title');
  // The axis codes at the end say what kind of thing it is; cutting the end throws them away.
  await expect(title).toContainText('Have you been diagnosed');
  await expect(title).toContainText(':Find:Pt:^Patient:Ord:PhenX');
  await expect(title).toHaveAttribute('title', long);
});

test('an opened result says what it offers, and the bar keeps its size', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await search(page, 'melanoma');

  const picker = page.locator('cedar-embeddable-term-picker');
  const before = await picker.locator('.tabs').boundingBox();
  // Nothing narrowed: the chip names the filter, with no clearing segment for a filter that is off.
  await expect(picker.locator('.filter-chip')).toHaveText('All ontologies');
  await expect(picker.locator('.filter-chip .clear')).toHaveCount(0);

  await picker.locator('.tab').nth(2).click();
  await picker.locator('.row.pick').first().click();
  // An ontology is one constraint, so it has one button.
  await expect(picker.locator('.selection-detail .use')).toHaveText(['Select']);
  const after = await picker.locator('.tabs').boundingBox();
  expect(after!.y).toBe(before!.y);

  // Each tab keeps its own open group, so a group opened on one tab is closed on the next.
  const pickFirstUnder = async (tab: string) => {
    const panel = picker.getByRole('tabpanel', { name: new RegExp(`^${tab}`) });
    await panel.locator('.rowhead').first().click();
    await panel.locator('.child').first().click();
  };

  // A class can be recorded as itself or with everything under it. The open tab decides which the
  // first button records, and only that one is filled.
  const offers = picker.locator('.offers .use');
  await picker.locator('.tab').nth(1).click();
  await pickFirstUnder('Branches');
  await expect(offers).toHaveText(['Select branch', 'Select term']);
  await expect(offers.first()).toHaveCSS('background-color', 'rgb(15, 118, 134)');
  await expect(offers.last()).toHaveCSS('background-color', 'rgb(255, 255, 255)');

  await picker.locator('.tab').nth(0).click();
  await pickFirstUnder('Terms');
  await expect(offers).toHaveText(['Select term', 'Select branch']);
  // The two are one width, and one above the other beside the tree.
  const [term, branch] = [await offers.first().boundingBox(), await offers.last().boundingBox()];
  expect(term!.width).toBeCloseTo(branch!.width, 0);
  expect(branch!.y).toBeGreaterThan(term!.y + term!.height);
  expect((await picker.locator('.tabs').boundingBox())!.y).toBe(before!.y);
});

for (const [tab, chosen] of [
  [0, ['class', 'branch']],
  [1, ['branch', 'class']],
] as const)
  test(`each button records its own kind of constraint, from the ${tab ? 'Branches' : 'Terms'} tab`, async ({
    page,
  }) => {
    await stubSearch(page, () => MELANOMA);
    await stubHierarchy(page, () => null);
    await openPicker(page);
    await page.evaluate(() => {
      const host = window as unknown as { picks: string[] };
      host.picks = [];
      document
        .querySelector('cedar-embeddable-term-picker')
        ?.addEventListener('selected', (event) =>
          host.picks.push((event as CustomEvent<{ type: string }>).detail.type),
        );
    });
    await search(page, 'melanoma');
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.locator('.tab').nth(tab).click();
    await expect(picker.locator('.tab').nth(tab)).toHaveAttribute('aria-selected', 'true');
    await picker.locator('.rowhead').first().click();
    await picker.locator('.child').first().click();
    const buttons = picker.locator('.offers .use');
    await expect(buttons).toHaveCount(2);
    for (const button of await buttons.all()) await button.click();
    expect(await page.evaluate(() => (window as unknown as { picks: string[] }).picks)).toEqual(chosen);
  });

test('the table shows the release and warns about duplicate selections', async ({ page }) => {
  await stubSearch(page, () => ({
    ...MELANOMA,
    sources: MELANOMA.sources.map((source) => ({ ...source, authority: 'bioportal', authorityLabel: 'BioPortal' })),
  }));
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker').evaluate((node) => {
    (node as HTMLElement & { selectionMode: string }).selectionMode = 'constraints';
  });
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child').first().click();
  const picker = page.locator('cedar-embeddable-term-picker');
  const term = picker.locator('.child').first();
  await term.dblclick();
  const release = picker.locator('.constraint-table .source-release').last();
  await expect(release).toContainText('BioPortal');
  await expect(release).toContainText('latest');
  await term.dblclick();
  const warning = page.locator('cedar-embeddable-term-picker .selection-error');
  await expect(warning).toHaveText('This selection is already in the table.');
  await expect(warning).toHaveCSS('margin-top', '0px');
  await expect(warning).toHaveCSS('margin-bottom', '0px');
  await expect(warning).toHaveCSS('padding-top', '4px');
  await expect(warning).toHaveCSS('padding-bottom', '4px');
});

test('opening a fold selects the first row it opens onto', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await search(page, 'melanoma');

  await expect(page.locator('cedar-embeddable-term-picker .marked')).toHaveCount(0);
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();

  // The first row is the answer an author opening a label is most likely to want, so it is marked
  // without a second click. Marked, not opened: no panel, and so no hierarchy fetched.
  const children = page.locator('cedar-embeddable-term-picker .child');
  await expect(children.first()).toHaveClass(/marked/);
  await expect(children.first()).toContainText('NCIT');
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(0);
});

test('a term picked from the tree becomes what the tree is about, ancestors kept above', async ({ page }) => {
  const amelanotic = 'http://ncit/Amelanotic';
  await stubSearch(page, () => MELANOMA);
  // Labels follow the IRI asked for, so the test can tell which term the panel is addressing.
  // Amelanotic answers with Melanoma above it, which is what re-rooting has to keep on screen.
  await stubHierarchy(page, (query) =>
    query.get('term_iri') === amelanotic
      ? {
          sourceAcronym: query.get('source_acronym'),
          termIri: amelanotic,
          termLabel: 'Amelanotic Melanoma',
          path: [{ termIri: 'http://ncit/Melanoma', termLabel: 'Melanoma' }],
          children: [
            { termIri: 'http://ncit/Spitzoid', termLabel: 'Spitzoid Melanoma', hasChildren: false, descendantCount: 0 },
          ],
          totalCount: 1,
          descendantCount: 4,
        }
      : {
          sourceAcronym: query.get('source_acronym'),
          termIri: query.get('term_iri'),
          termLabel: 'Melanoma',
          children: [{ termIri: amelanotic, termLabel: 'Amelanotic Melanoma', hasChildren: true, descendantCount: 4 }],
          totalCount: 1,
          descendantCount: 321,
        },
  );
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();

  const identifier = page.locator('cedar-embeddable-term-picker .detail dd.iri');
  const tree = page.locator('cedar-embeddable-term-picker .tree');
  await expect(identifier).toHaveText('http://ncit/Melanoma');
  // The row the author searched into is the subject to begin with.
  await expect(tree.locator('.node.self')).toContainText('Melanoma');

  await tree.locator('.node', { hasText: 'Amelanotic Melanoma' }).locator('.term').click();

  // The clicked term is now both the selection and what the tree is about. The row it was reached
  // from is only where the author started, so the panel no longer addresses it.
  await expect(identifier).toHaveText(amelanotic);
  await expect(tree.locator('.node.self')).toContainText('Amelanotic Melanoma');
  // The picked term is framed in the theme colour as well as tinted, because the tint alone is too
  // faint to mark it.
  await expect(tree.locator('.node.picked > .term')).toHaveCSS('box-shadow', 'rgb(15, 118, 134) 0px 0px 0px 1px inset');
  // Its own children are what hangs below it now.
  await expect(tree).toContainText('Spitzoid Melanoma');
  // And the way back is on screen: the step it came from stands above it.
  await expect(tree.locator('.node').first()).toContainText('Melanoma');
  await expect(tree).toBeVisible();
});

test('a term selected in one release is looked for in the next, and falls back when it is gone', async ({ page }) => {
  const inBoth = 'http://ncit/InBoth';
  const goneLater = 'http://ncit/GoneLater';
  await stubSearch(page, (body) =>
    body.includeVersions
      ? {
          sources: [
            source('NCIT', {
              name: 'National Cancer Institute Thesaurus',
              versionCount: 2,
              declaredVersion: '26.07d',
              versions: [
                { id: 'hash-new', declaredVersion: '26.07d' },
                { id: 'hash-old', declaredVersion: '26.06e' },
              ],
            }),
          ],
          results: { ontology: results([]) },
        }
      : MELANOMA,
  );
  // The older release holds both children; the newer one dropped the second.
  await stubHierarchy(page, (query) => {
    const iri = query.get('term_iri');
    const old = query.get('version_id') === 'hash-old';
    if (iri === goneLater && !old) {
      return null;
    }
    if (iri === inBoth || iri === goneLater) {
      return {
        sourceAcronym: 'NCIT',
        termIri: iri,
        termLabel: iri === inBoth ? 'In Both' : 'Gone Later',
        path: [{ termIri: 'http://ncit/Melanoma', termLabel: 'Melanoma' }],
        totalCount: 0,
        descendantCount: 0,
      };
    }
    return {
      sourceAcronym: 'NCIT',
      termIri: iri,
      termLabel: 'Melanoma',
      children: old
        ? [
            { termIri: inBoth, termLabel: 'In Both', hasChildren: false, descendantCount: 0 },
            { termIri: goneLater, termLabel: 'Gone Later', hasChildren: false, descendantCount: 0 },
          ]
        : [{ termIri: inBoth, termLabel: 'In Both', hasChildren: false, descendantCount: 0 }],
      totalCount: old ? 2 : 1,
      descendantCount: 2,
    };
  });
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  const ncit = page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' });
  await ncit.click();
  await ncit.locator('button.of').click();

  // Step to the older release, where both children exist, and select the one that will vanish.
  await page.locator('cedar-embeddable-term-picker .release').nth(1).click();
  const identifier = page.locator('cedar-embeddable-term-picker .detail dd.iri');
  await page.locator('cedar-embeddable-term-picker .tree .node', { hasText: 'Gone Later' }).locator('.term').click();
  await expect(identifier).toHaveText(goneLater);

  // Back to the release that dropped it: the selection falls back to the row's own term.
  await page.locator('cedar-embeddable-term-picker .release').first().click();
  await expect(identifier).toHaveText('http://ncit/Melanoma');
  await expect(page.locator('cedar-embeddable-term-picker .tree .node.picked')).toContainText('Melanoma');
});

test('an ontology can be chosen before a term, cancelled, applied and cleared', async ({ page }) => {
  const sources = [source('DOID', { name: 'Human Disease Ontology' })];
  const requests = await stubSearch(page, (body) =>
    body.ontologyOrder
      ? {
          sources,
          results: { ontology: results([ontologyHit('DOID', 1, true)]) },
        }
      : { sources, results: { class: results([classHit('DOID', 'melanoma')]) } },
  );
  await openPicker(page);
  const picker = page.locator('cedar-embeddable-term-picker');
  const chip = picker.locator('.filter-chip');
  const panel = picker.locator('.filter-popover');
  await expect(picker.getByRole('searchbox')).toHaveAttribute('autocomplete', 'off');
  for (const query of ['human disease', 'doid']) {
    await chip.locator('button').first().click();
    const input = panel.getByRole('searchbox');
    await expect(input).toHaveAttribute('autocomplete', 'off');
    await input.fill(query);
    await panel.locator('.candidate', { hasText: 'Human Disease Ontology' }).click();
    await panel.getByRole('button', { name: query === 'doid' ? 'Apply' : 'Cancel', exact: true }).click();
    await expect(chip).toContainText(query === 'doid' ? 'DOID' : 'All ontologies');
  }
  await search(page, 'melanoma');
  expect(requests.bodies).toContainEqual(
    expect.objectContaining({ query: 'melanoma', sources: [{ sourceAcronym: 'DOID' }] }),
  );
  await chip.locator('.clear').click();
  await expect(chip).toHaveText('All ontologies');
});

test('narrowing changes what the rows hold, not how they are drawn', async ({ page }) => {
  const scoped = {
    sources: [source('DOID', { name: 'Human Disease Ontology' })],
    results: {
      class: results(
        [
          classHit('DOID', 'disease'),
          classHit('DOID', 'lung disease'),
          classHit('DOID', 'lower respiratory tract disease'),
        ],
        { totalCount: 3, distinctLabelCount: 3 },
      ),
    },
  };
  await stubSearch(page, (body) => {
    // The narrowing panel asks for its own ranking; without an answer there is nothing to narrow to.
    if (body.ontologyOrder === 'matches') {
      return {
        sources: [source('DOID', { name: 'Human Disease Ontology' })],
        results: { ontology: results([ontologyHit('DOID', 3, true)]) },
      };
    }
    return body.sources?.length ? scoped : MELANOMA;
  });
  await openPicker(page);
  await search(page, 'disease');

  // Whatever the unnarrowed list is, it is folded rows with a twist apiece.
  const rows = page.locator('cedar-embeddable-term-picker .rowhead');
  const before = await rows.count();
  expect(before).toBeGreaterThan(0);

  await page.locator('cedar-embeddable-term-picker .filter-chip > button').first().click();
  await page.locator('cedar-embeddable-term-picker .candidate', { hasText: 'DOID' }).click();
  await page.locator('cedar-embeddable-term-picker .filter-popover footer .primary').click();
  // On, the chip names the ontology and offers to clear it.
  await expect(page.locator('cedar-embeddable-term-picker .filter-chip')).toContainText('DOID');
  await expect(page.locator('cedar-embeddable-term-picker .filter-chip .clear')).toHaveCount(1);

  // Narrowed, it is the same rows holding less — not a different presentation. A tree drawn here
  // instead meant the list an author was reading was replaced by another kind of thing.
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('in 1 ontology');
  await expect(page.locator('cedar-embeddable-term-picker .tree.scoped')).toHaveCount(0);
});

test('a node bigger than one read scrolls on rather than ending early', async ({ page }) => {
  const ALL = Array.from({ length: 120 }, (_, i) => ({
    termIri: `http://ncit/c${i}`,
    termLabel: `term ${String(i).padStart(3, '0')}`,
    hasChildren: false,
    descendantCount: 0,
  }));
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, (query) => {
    const offset = Number(query.get('offset') ?? 0);
    return {
      sourceAcronym: query.get('source_acronym'),
      termIri: query.get('term_iri'),
      termLabel: 'Melanoma',
      children: ALL.slice(offset, offset + 50),
      totalCount: ALL.length,
      currentOffset: offset,
      descendantCount: ALL.length,
    };
  });
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();

  const tree = page.locator('cedar-embeddable-term-picker .detail .tree');
  // The term the panel is about is a row too; these assertions are about its children.
  const terms = tree.locator('.node:not(.self) .term');
  await expect(terms).toHaveCount(50);

  // A tree scrolls what has been fetched, so without this its scrollbar ends at fifty of a hundred
  // and twenty and the rest of the node is unreachable.
  const toBottom = () =>
    tree.evaluate((el: HTMLElement) => {
      // Setting scrollTop already emits a native scroll. A second synthetic event can request
      // another page after the first reply, making the intermediate count engine-dependent.
      el.scrollTop = el.scrollHeight;
    });
  await toBottom();
  await expect(terms).toHaveCount(100);
  // Appended rather than replaced: what was already read stays where it was.
  await expect(terms.first()).toHaveText('term 000');
  await toBottom();
  await expect(terms).toHaveCount(120);
  await expect(terms).toHaveText(ALL.map((term) => term.termLabel));
});

test('a marked term shows what it is offering', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  // Each node answers with its own children, as the server does: Neoplasm holds the path's next
  // step beside a sibling, and Melanoma holds the term below it.
  await stubHierarchy(page, (query) => {
    const neoplasm = query.get('term_iri') === 'http://ncit/Neoplasm';
    return {
      sourceAcronym: query.get('source_acronym'),
      termIri: query.get('term_iri'),
      termLabel: neoplasm ? 'Neoplasm' : 'Melanoma',
      path: neoplasm
        ? []
        : [
            { termIri: 'http://ncit/Neoplasm', termLabel: 'Neoplasm' },
            { termIri: 'http://ncit/Melanocytic', termLabel: 'Melanocytic Neoplasm' },
          ],
      children: neoplasm
        ? [
            { termIri: 'http://ncit/Benign', termLabel: 'Benign Neoplasm', hasChildren: false, descendantCount: 0 },
            {
              termIri: 'http://ncit/Melanocytic',
              termLabel: 'Melanocytic Neoplasm',
              hasChildren: true,
              descendantCount: 2,
            },
          ]
        : [
            {
              termIri: 'http://ncit/Amelanotic',
              termLabel: 'Amelanotic Melanoma',
              hasChildren: false,
              descendantCount: 0,
            },
          ],
      totalCount: 4,
      descendantCount: 321,
    };
  });
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();

  const ncit = page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' });
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(0);
  await ncit.click();

  const detail = page.locator('cedar-embeddable-term-picker .detail');
  // The chain above the term and what hangs below it, which is what tells one "Melanoma" from
  // another when the label alone cannot.
  const tree = detail.locator('.tree .node:not(.narrow)');
  await expect(tree).toHaveText([/Neoplasm/, /Melanocytic Neoplasm/, /Melanoma/, /Amelanotic Melanoma/]);
  await expect(detail.locator('.tree .node.self')).toContainText('Melanoma');

  // An ancestor opens where it stands, showing what else is beside the path rather than replacing
  // the tree with a different one.
  await tree.first().locator('.twist').click();
  await expect(tree).toHaveText([
    /Neoplasm/,
    /Benign Neoplasm/,
    /Melanocytic Neoplasm/,
    /Melanoma/,
    /Amelanotic Melanoma/,
  ]);
  // The other names it goes by, which is what says whether the concept is the one meant.
  await expect(detail).toContainText('Also called');
  await expect(detail).toContainText('Cutaneous melanoma');

  // Clicking the marked row again closes the panel it opened, which is the only way out of a tree
  // deep enough to fill the list. What was selected stays selected.
  await ncit.click();
  await expect(detail).toHaveCount(0);
  // Collapsing a hierarchy is not unselecting a row: the row stays marked.
  await expect(ncit).toHaveClass(/marked/);
  await ncit.click();
  await expect(detail).toHaveCount(1);

  // One at a time: marking another row moves the panel with the mark.
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'DOID' }).click();
  await expect(detail.locator('.tree .node.self')).toContainText('Melanoma');
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(1);
});

test('a click marks a row and a second act chooses it', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .tab').nth(2).click();

  const chosen: unknown[] = [];
  await page.exposeFunction('recordChoice', (constraint: unknown) => chosen.push(constraint));
  await page.evaluate(() =>
    document
      .querySelector('cedar-embeddable-term-picker')!
      .addEventListener('selected', (event) =>
        (window as unknown as { recordChoice: (c: unknown) => void }).recordChoice((event as CustomEvent).detail),
      ),
  );

  const rows = page.locator('cedar-embeddable-term-picker .row.pick');
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/marked/);
  // A click is not a decision. Nothing has been emitted, and marking another row moves the mark.
  expect(chosen).toHaveLength(0);
  await rows.nth(1).click();
  await expect(rows.first()).not.toHaveClass(/marked/);
  await expect(rows.nth(1)).toHaveClass(/marked/);

  await rows.nth(1).dblclick();
  expect(chosen).toHaveLength(1);
  expect((chosen[0] as { sourceAcronym: string }).sourceAcronym).toBe('NCIT');

  // Enter opens the row rather than committing it: a keyboard gets the look a double click gave a
  // mouse for free, and the panel it opens carries the control that writes the constraint.
  await rows.first().locator('.opens').press('Enter');
  expect(chosen).toHaveLength(1);
  await expect(rows.first()).toHaveClass(/marked/);

  await page.locator('cedar-embeddable-term-picker .use').first().click();
  expect((chosen[1] as { sourceAcronym: string }).sourceAcronym).toBe('MELO');
});

test('a prose version is visually bounded while its full text remains available', async ({ page }) => {
  // owl:versionInfo is free text. The longest one the catalog holds is 782 characters of prose,
  // and a row that lays it out is a row with no room for anything else.
  const prose =
    'New modular version of the SSN ontology. This ontology was originally developed by the ' +
    'W3C Semantic Sensor Networks Incubator Group and revised for the 2017 Recommendation.';
  await stubSearch(page, () => ({
    sources: [source('SSN', { name: 'Semantic Sensor Network', declaredVersion: prose })],
    results: { ontology: results([ontologyHit('SSN', 12, true)]) },
  }));
  await openPicker(page);
  await search(page, 'sensor');
  await page.locator('cedar-embeddable-term-picker .tab').nth(2).click();

  const version = page.locator('cedar-embeddable-term-picker .version');
  await expect(version).toHaveAttribute('title', `Version ${prose}`);
  const shown = (await version.innerText()).trim();
  expect(shown).toBe(prose);
  expect(await version.evaluate((element) => element.scrollWidth > element.clientWidth + 1)).toBe(true);

  // The row it sits in stays the height of an ordinary one.
  const rows = page.locator('cedar-embeddable-term-picker .row');
  const box = await rows.first().boundingBox();
  expect(box!.height).toBeLessThan(48);
});

test('narrowing ranks by matching terms and survives being used', async ({ page }) => {
  const recorded = await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches'
      ? {
          sources: [
            source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
            source('BERO', { name: 'Biological and Environmental Research Ontology' }),
          ],
          results: { ontology: results([ontologyHit('NCIT', 950, false), ontologyHit('BERO', 782, false)]) },
        }
      : MELANOMA,
  );
  await openPicker(page);
  await search(page, 'melanoma');

  const chip = page.locator('cedar-embeddable-term-picker .filter-chip > button').first();
  await chip.click();
  const candidates = page.locator('cedar-embeddable-term-picker .candidate');
  // Ranked by what each holds, not by its name: NCIT with 950 before BERO with 782.
  await expect(candidates.first()).toContainText('NCIT');
  await expect(candidates.first()).toContainText('950');

  // Ticking is a draft: nothing is asked until Apply, so a run of clicks is one search.
  const asked = recorded.bodies.length;
  await candidates.first().click();
  await expect(candidates.first().locator('input[type=checkbox]')).toBeChecked();
  await page.waitForTimeout(400);
  expect(recorded.bodies.length).toBe(asked);

  await page.locator('cedar-embeddable-term-picker .filter-popover footer .primary').click();
  await expect(page.locator('cedar-embeddable-term-picker .filter-chip')).toContainText('NCIT');
  await expect
    .poll(() => (recorded.bodies.at(-1) as { sources?: { sourceAcronym: string }[] }).sources)
    .toEqual([{ sourceAcronym: 'NCIT' }]);

  // Reopened, the panel holds the ranking it had, names and all, with the choice ticked. It once
  // emptied itself to ask again, and the narrowed answer names only the ontology it was narrowed to.
  await chip.click();
  await expect(candidates).toHaveCount(2);
  await expect(candidates.first().locator('input[type=checkbox]')).toBeChecked();
  await expect(candidates.nth(1)).toContainText('Biological and Environmental Research Ontology');
});

test('ontology name searches do not report a rank for the term search', async ({ page }) => {
  const recorded = await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches' || body.query === 'BERO'
      ? {
          sources: [source('NCIT'), source('BERO')],
          results: { ontology: results([ontologyHit('NCIT', 950, false), ontologyHit('BERO', 782, false)]) },
        }
      : MELANOMA,
  );
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.filter-chip > button').first().click();
  const panel = picker.locator('.filter-popover');
  const filter = panel.locator('input:not([type=checkbox])').first();
  await filter.fill('BERO');
  await expect(panel.locator('.candidate')).toHaveCount(1);
  await panel.locator('.candidate').click();
  await filter.fill('');
  await expect(panel.locator('.candidate')).toHaveCount(2);
  expect(recorded.selections).toEqual([]);
  await panel.locator('footer .primary').click();
  await expect(picker.locator('.filter-chip')).toContainText('BERO');
  expect(recorded.selections).toEqual([]);
});

test('the narrowing panel floats over the results, and Escape closes it and nothing else', async ({ page }) => {
  await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches' || body.query === 'BERO'
      ? {
          sources: [
            source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
            source('BERO', { name: 'Biological and Environmental Research Ontology' }),
          ],
          results: { ontology: results([ontologyHit('NCIT', 950, false), ontologyHit('BERO', 782, false)]) },
        }
      : MELANOMA,
  );
  await page.goto('/?mode=constraints');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await search(page, 'melanoma');
  const tabs = page.locator('cedar-embeddable-term-picker .tabs');
  const listed = page.locator('cedar-embeddable-term-picker .results');
  const before = { tabs: await tabs.boundingBox(), listed: await listed.boundingBox() };

  await page.locator('cedar-embeddable-term-picker .filter-chip > button').first().click();
  const panel = page.locator('cedar-embeddable-term-picker .filter-popover');
  await expect(panel).toBeVisible();
  // In the top layer, so the host's scrolling dialog cannot clip it.
  expect(await panel.evaluate((element) => element.matches(':popover-open'))).toBe(true);
  // Focus starts in the finder, which is the way into a long list.
  await expect(panel.locator('input[type=search]')).toBeFocused();
  // Nothing under it moved to make room.
  expect(await tabs.boundingBox()).toEqual(before.tabs);
  expect(await listed.boundingBox()).toEqual(before.listed);

  // Filtering the list leaves its height alone, so the panel's foot does not follow every keystroke.
  const list = panel.locator('.candidates');
  const rows = list.locator('.candidate');
  await expect(rows).toHaveCount(2);
  // A fresh offscreen row uses its intrinsic size until first paint. Compare it with the
  // rendered row without depending on when the browser decides to paint the list.
  const heights = await rows.first().evaluate((row) => {
    const copy = row.cloneNode(true) as HTMLElement;
    copy.style.contentVisibility = 'hidden';
    row.after(copy);
    const deferred = copy.getBoundingClientRect().height;
    copy.style.contentVisibility = 'visible';
    const rendered = copy.getBoundingClientRect().height;
    copy.remove();
    return { deferred, rendered };
  });
  expect(heights.deferred).toBe(heights.rendered);
  const tall = (await list.boundingBox())!.height;
  await panel.locator('input[type=search]').fill('BERO');
  await expect(page.locator('cedar-embeddable-term-picker .candidate')).toHaveCount(1);
  expect((await list.boundingBox())!.height).toBe(tall);

  // Escape closes the panel, not the picker around it, and hands focus back to the chip.
  let cancelled = false;
  await page.exposeFunction('cetpCancelled', () => (cancelled = true));
  await page.evaluate(() =>
    document
      .querySelector('cedar-embeddable-term-picker')!
      .addEventListener('cancelled', () => (window as unknown as { cetpCancelled(): void }).cetpCancelled()),
  );
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('cedar-embeddable-term-picker .filter-chip > button').first()).toBeFocused();
  expect(cancelled).toBe(false);

  // A click elsewhere closes it too, without applying what was ticked.
  await page.locator('cedar-embeddable-term-picker .filter-chip > button').first().click();
  await page.locator('cedar-embeddable-term-picker .candidate').first().click();
  await page.mouse.click(5, 5);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('cedar-embeddable-term-picker .filter-chip')).toHaveText('All ontologies');
});

test('a keystroke leaves the answered rows where they are until the next answer replaces them', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/search', async (route) => {
    const body = route.request().postDataJSON() as { query: string };
    if (body.query === 'melanomas') await held;
    await route.fulfill({ json: { query: body.query, ...MELANOMA } });
  });
  await page.goto('/?mode=constraints');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await search(page, 'melanoma');
  const rows = page.locator('cedar-embeddable-term-picker .rowhead');
  const count = await rows.count();
  const picker = page.locator('cedar-embeddable-term-picker .picker');
  const height = (await picker.boundingBox())!.height;

  await page.locator('cedar-embeddable-term-picker .search input[type=search]').press('End');
  await page.keyboard.type('s');
  // The search is under way and the last answer is still the one on screen: the same rows, no
  // "No terms match", and a picker of the same height. The status line was already laid out.
  await expect(page.locator('cedar-embeddable-term-picker .working')).not.toHaveClass(/idle/);
  await expect(rows).toHaveCount(count);
  await expect(page.locator('cedar-embeddable-term-picker .results .empty')).toHaveCount(0);
  expect((await picker.boundingBox())!.height).toBe(height);

  release();
  await expect(page.locator('cedar-embeddable-term-picker .working')).toHaveClass(/idle/);
  await expect(rows).toHaveCount(count);
  expect((await picker.boundingBox())!.height).toBe(height);
});

test('nothing is said to match or not before a search has answered', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await page.goto('/?mode=constraints');
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await page.locator('cedar-embeddable-term-picker .search input[type=search]').fill('me');
  // Below the corpus-wide floor the picker says why it did not search, and only that.
  await expect(page.locator('cedar-embeddable-term-picker .notice')).toContainText('at least 3 characters');
  await expect(page.locator('cedar-embeddable-term-picker .results .empty')).toHaveCount(0);
  await page.locator('cedar-embeddable-term-picker .search input[type=search]').fill('');
  await expect(page.locator('cedar-embeddable-term-picker .notice')).toHaveCount(0);
  await expect(page.locator('cedar-embeddable-term-picker .results .empty')).toHaveCount(0);
});

test('the list fills itself, asks for one type, and keeps the ontologies it learns', async ({ page }) => {
  // A first page the server can follow with another: twenty-five labels, as it pages terms. A page
  // of fewer is the whole list, and nothing is asked for after it.
  const first = {
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      class: results(
        [
          ...MELANOMA_TERMS,
          ...Array.from({ length: 23 }, (_, i) => classHit('NCIT', `melanoma ${String(i).padStart(2, '0')}`)),
        ],
        { totalCount: 5439, distinctLabelCount: 2552 },
      ),
    },
  };
  const recorded = await stubSearch(page, (body) =>
    pageOf(body) === 2
      ? {
          sources: [source('LATER', { name: 'An Ontology From Page Two' })],
          results: {
            class: results([classHit('LATER', 'Intraocular melanoma')], {
              totalCount: 5439,
              distinctLabelCount: 2552,
              page: 2,
            }),
          },
        }
      : first,
  );
  // A box tall enough that a full page leaves room below it.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await openPicker(page);
  await search(page, 'melanoma');

  // Scrolling asks for more, and a first page too short to scroll asks on its own — otherwise a
  // tab whose page one does not fill the box could never reach page two.
  const arrived = page.locator('cedar-embeddable-term-picker .rowhead', { hasText: 'Intraocular melanoma' });
  await expect(arrived).toBeVisible();

  // A short page is the end of the list, and the list says so rather than asking again. Only the
  // handled answer to page two can say it, so everything below reads a list that has stopped growing.
  await expect(page.locator('cedar-embeddable-term-picker .tail')).toContainText('no more matches');
  await expect(page.locator('cedar-embeddable-term-picker .working')).toHaveClass(/\bidle\b/);
  // And it never claimed to be reading more of a list that did not exist yet.
  await expect(page.locator('cedar-embeddable-term-picker .tail')).not.toContainText('reading more');

  // Asked once past page one. A second request for page two, or one past the short page, shows here.
  // The development host's startup "disease" query can page too when its answer arrives before
  // the query above replaces it, so only this query's requests count.
  const paged = (recorded.bodies as (SearchBody & { page?: number })[]).filter(
    (body) => body.query === 'melanoma' && (body.offset ?? 0) > 0,
  );
  expect(paged.map((body) => body.offset)).toEqual([25]);
  expect(paged[0].types).toEqual(['class']);
  expect(paged[0].limit).toBe(25);
  expect(paged[0].page, 'the request pages by offset alone').toBeUndefined();

  // Appended once. A page appended to itself folds into the row it repeats, so the number of rows
  // cannot show it. The row's count of the terms under it, and the terms themselves, can.
  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toHaveCount(26);
  await expect(arrived).toHaveCount(1);
  await expect(arrived).toContainText('in 1 ontology');

  // A row reads its ontology's name from the envelope, and page two names one page one did not.
  await arrived.click();
  const terms = page.locator('cedar-embeddable-term-picker .child');
  await expect(terms).toHaveCount(1);
  await expect(terms.first()).toContainText('An Ontology From Page Two');
});

test('the release count opens the whole history, and choosing from it pins', async ({ page }) => {
  await stubSearch(page, (body) =>
    body.includeVersions
      ? {
          sources: [
            source('NCIT', {
              name: 'National Cancer Institute Thesaurus',
              versionCount: 3,
              declaredVersion: '26.07d',
              versions: [
                {
                  id: 'hash-c-0123456789abcdef',
                  effectiveDate: '2026-07-01',
                  declaredVersion: '26.07d',
                },
                {
                  id: 'hash-b-0123456789abcdef',
                  effectiveDate: '2026-06-03',
                  declaredVersion: '26.06e',
                },
                { id: 'hash-a-0123456789abcdef', effectiveDate: '2026-05-06' },
              ],
            }),
          ],
          results: { ontology: results([]) },
        }
      : MELANOMA,
  );
  // The hierarchy is asked for per release, so the stub answers whichever one is requested.
  await stubHierarchy(page, (query) => ({
    sourceAcronym: query.get('source_acronym'),
    termIri: query.get('term_iri'),
    termLabel: `Melanoma at ${query.get('version_id') ?? 'latest'}`,
    totalCount: 0,
    descendantCount: 0,
  }));
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .tab').nth(1).click();
  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toHaveCount(1);
  await page.locator('cedar-embeddable-term-picker .rowhead').click();

  const chosen: unknown[] = [];
  await page.exposeFunction('recordChoice', (constraint: unknown) => chosen.push(constraint));
  await page.evaluate(() =>
    document
      .querySelector('cedar-embeddable-term-picker')!
      .addEventListener('selected', (event) =>
        (window as unknown as { recordChoice: (c: unknown) => void }).recordChoice((event as CustomEvent).detail),
      ),
  );

  // Mark the row first: the panel belongs to a marked row, and the release list opens beside it.
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();
  await page.locator('cedar-embeddable-term-picker button.of', { hasText: 'of 3' }).click();
  const releases = page.locator('cedar-embeddable-term-picker .release');
  await expect(releases).toHaveCount(3);

  // Each release says what identifies it to a person and what makes a pin reproducible.
  await expect(releases.first()).toContainText('26.07d');
  await expect(releases.first()).toContainText('2026-07-01');
  await expect(releases.first()).toContainText('hash-c-01234');
  await expect(releases.first()).toContainText('latest');
  // A release with no declared version says so rather than showing a gap.
  await expect(releases.nth(2)).toContainText('no declared version');

  // The row reads the current release until one is chosen, and the panel marks which — a list
  // where none is picked out reads as one nothing has been chosen from.
  await expect(releases.first()).toHaveClass(/on/);
  await expect(releases.nth(1)).not.toHaveClass(/on/);
  // The mark is a frame in the theme colour as well as a tint, because the tint alone is too faint.
  await expect(releases.first()).toHaveCSS('box-shadow', 'rgb(15, 118, 134) 0px 0px 0px 1px inset');
  await expect(releases.nth(1)).toHaveCSS('box-shadow', 'none');
  await releases.nth(1).click();
  await expect(releases.nth(1)).toHaveClass(/on/);
  // Choosing a release opens the row it belongs to, so the change has somewhere to show.
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(1);

  // And the release rows toggle it: the one already showing folds the hierarchy away, and a
  // different release always opens, since it has something new to show.
  await releases.nth(1).click();
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(0);
  await releases.nth(1).click();
  await expect(page.locator('cedar-embeddable-term-picker .detail')).toHaveCount(1);
  // The release in use states all three of what a pinned constraint records: version, date and hash.
  await expect(releases.nth(1)).toContainText('26.06e');
  await expect(releases.nth(1)).toContainText('2026-06-03');
  await expect(releases.nth(1)).toContainText('hash-b-01234');
  // The tree is of a release, so stepping to another one reads it again rather than waiting for a
  // read that was never started.
  await expect(page.locator('cedar-embeddable-term-picker .tree .node.self')).toContainText(
    'Melanoma at hash-b-0123456789abcdef',
  );
  await expect(page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).locator('.version')).toHaveText(
    '26.06e',
  );

  const ncit = page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' });
  await ncit.dblclick();
  expect((chosen[0] as { version?: { id: string } }).version?.id).toBe('hash-b-0123456789abcdef');

  // Choosing latest again writes nothing: freeze-on-publish resolves an unpinned constraint at
  // publish time, and pinning today's version would silently take that away.
  await releases.first().click();
  await expect(ncit.locator('.version')).toHaveText('26.07d');
  await ncit.dblclick();
  expect((chosen[1] as { version?: unknown }).version).toBeUndefined();
});

test('a picker of one term says beside the tree what identifies the term and what it means', async ({ page }) => {
  // A definition is the evidence that settles a choice between terms of one name.
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await search(page, 'melanoma');

  const detail = page.locator('cedar-embeddable-term-picker .detail');
  const before = await page.locator('cedar-embeddable-term-picker .tabs').boundingBox();
  const rows = page.locator('cedar-embeddable-term-picker .child.pick');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await rows.filter({ hasText: 'DOID' }).first().click();
  await expect(detail.locator('dt:not(.sr-only)').filter({ hasText: /^(Identifier|Definition)$/ })).toHaveText([
    'Identifier',
    'Definition',
  ]);
  await expect(detail).toContainText('abnormally proliferating cells');

  // NCIT asserts no definition here, so the detail has no line for one.
  await rows.filter({ hasText: 'NCIT' }).first().click();
  await expect(detail.locator('dt', { hasText: 'Identifier' })).toHaveCount(1);
  await expect(detail.locator('dt', { hasText: 'Definition' })).toHaveCount(0);
  // Neither moves the search or the tabs.
  expect((await page.locator('cedar-embeddable-term-picker .tabs').boundingBox())!.y).toBe(before!.y);

  // The table says both in a chosen row's details, so a picker that fills one leaves them out here.
  await page.locator('cedar-embeddable-term-picker').evaluate((element) => {
    element.setAttribute('selection-mode', 'constraints');
  });
  await expect(detail.locator('dt', { hasText: 'Identifier' })).toHaveCount(0);
});

/*
 * Why a tree is missing, in the store's own words.
 *
 * A term absent from a pinned release, a release nothing answers to and a request that failed were
 * one sentence: "the store holds no hierarchy for this term". The first of those is the interesting
 * one — ICO's 2020 release predates its import of MONDO, so a term the three later releases hold is
 * genuinely outside that one, and an author told only that the store holds nothing goes looking for
 * a broken ingest instead of stepping the release forward.
 */

test('a term outside the pinned release says which release, not that the store is empty', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => ({
    status: 404,
    message:
      'Release 4d5f70524a48 of ICO does not contain http://purl.obolibrary.org/obo/MONDO_0000001. ' +
      'Another release of the same source may contain it.',
  }));
  await openPicker(page);
  await search(page, 'melanoma');

  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();

  const detail = page.locator('cedar-embeddable-term-picker .detail');
  await expect(detail).toContainText('does not contain');
  await expect(detail).toContainText('Another release of the same source may contain it');
  // The old sentence claimed something about the store that the store had not said.
  await expect(detail).not.toContainText('holds no hierarchy');
});

test('a hierarchy that could not be read is reported as a failure, not as an answer', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => ({ status: 500, message: 'the index is being rebuilt' }));
  await openPicker(page);
  await search(page, 'melanoma');

  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();

  const detail = page.locator('cedar-embeddable-term-picker .detail');
  // Said as a failure: nothing was read, so nothing is known here about what the store holds.
  await expect(detail).toContainText('could not be read');
  await expect(detail).toContainText('the index is being rebuilt');
  await expect(detail).not.toContainText('holds no');
});

test('a capped list of children says how much of itself is on screen', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  // 3 of 194, the shape of DOID's "disease": the panel must not present the three as the whole of
  // what the node has, which is how a reader concludes a term is missing from a release.
  await stubHierarchy(page, (query) => ({
    sourceAcronym: query.get('source_acronym'),
    termIri: query.get('term_iri'),
    termLabel: 'Melanoma',
    children: [
      { termIri: 'http://ncit/A', termLabel: 'Amelanotic Melanoma', hasChildren: false, descendantCount: 0 },
      { termIri: 'http://ncit/B', termLabel: 'Balloon Cell Melanoma', hasChildren: false, descendantCount: 0 },
      { termIri: 'http://ncit/C', termLabel: 'Cutaneous Melanoma', hasChildren: false, descendantCount: 0 },
    ],
    totalCount: 194,
    descendantCount: 321,
  }));
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  await page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' }).click();

  await expect(page.locator('cedar-embeddable-term-picker .tree .node.self')).toContainText('3 of 194');
});

test('a term the pinned release does not hold cannot be recorded', async ({ page }) => {
  // The case the fall-back cannot cover: it is the row's own term that the pinned release lacks, so
  // there is nothing safer to fall back to. ICO is the real example — its 2020 release predates its
  // import of MONDO, and the index the search answered from holds the term at the current release.
  await stubSearch(page, (body) =>
    body.includeVersions
      ? {
          sources: [
            source('NCIT', {
              name: 'National Cancer Institute Thesaurus',
              versionCount: 2,
              declaredVersion: '26.07d',
              versions: [
                { id: 'hash-new', declaredVersion: '26.07d' },
                { id: 'hash-old', declaredVersion: '26.06e' },
              ],
            }),
          ],
          results: { ontology: results([]) },
        }
      : MELANOMA,
  );
  await stubHierarchy(page, (query) =>
    query.get('version_id') === 'hash-old'
      ? { status: 404, message: 'Release hash-old of NCIT does not contain ' + query.get('term_iri') + '.' }
      : {
          sourceAcronym: 'NCIT',
          termIri: query.get('term_iri'),
          termLabel: 'Melanoma',
          children: [],
          totalCount: 0,
          descendantCount: 0,
        },
  );
  await openPicker(page);
  await page.evaluate(() => {
    const host = window as unknown as { picks: number };
    host.picks = 0;
    document.querySelector('cedar-embeddable-term-picker')?.addEventListener('selected', () => (host.picks += 1));
  });
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .rowhead').first().click();
  const ncit = page.locator('cedar-embeddable-term-picker .child', { hasText: 'NCIT' });
  await ncit.click();
  await ncit.locator('button.of').click();

  // Pin the release that does not hold it.
  await page.locator('cedar-embeddable-term-picker .release').nth(1).click();

  // The row stays marked and keeps the release the author chose, and the picker says why it is stuck.
  await expect(ncit).toHaveClass(/marked/);
  await expect(ncit.locator('.version')).toHaveText('26.06e');
  await expect(page.locator('cedar-embeddable-term-picker .picker > .blocked')).toContainText('does not contain');
  for (const button of await page.locator('cedar-embeddable-term-picker .offers .use').all())
    await expect(button).toBeDisabled();

  // Committing is refused: a constraint naming a term its release lacks resolves to nothing later.
  await ncit.dblclick();
  expect(await page.evaluate(() => (window as unknown as { picks: number }).picks)).toBe(0);
});

test('a value set the pinned release does not hold cannot be recorded', async ({ page }) => {
  // A value set was recorded with its release unchecked, so a release without it went into the
  // template and resolved to no values. It is now asked of its release as a term is, and the bar
  // says the same two things: that the release is being checked, and that it lacks the value set.
  const iri = 'http://vs.example/study-type';
  const versions = [
    { id: 'hash-new', declaredVersion: '0.2.2' },
    { id: 'hash-mid', declaredVersion: '0.2.0' },
    { id: 'hash-old', declaredVersion: '0.1.0' },
  ];
  await stubSearch(page, (body) =>
    body.includeVersions
      ? { sources: [source('CEDARVS', { versionCount: 3, declaredVersion: '0.2.2', versions })], results: {} }
      : {
          ...MELANOMA,
          sources: [...MELANOMA.sources, source('CEDARVS', { versionCount: 3, declaredVersion: '0.2.2' })],
          results: {
            ...MELANOMA.results,
            valueSet: results([
              {
                type: 'valueSet',
                sourceSystem: 'bioportal',
                sourceAcronym: 'CEDARVS',
                termBaseIri: iri,
                termBaseLabel: 'Study Type',
                termCount: 4,
              },
            ]),
          },
        },
  );
  const asked: URLSearchParams[] = [];
  let answer: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/search/hierarchy*', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    asked.push(query);
    await held;
    await route.fulfill(
      query.get('version_id') === 'hash-old'
        ? {
            status: 404,
            json: {
              message: `Release hash-old of CEDARVS does not contain ${iri}. Another release of the same source may contain it.`,
            },
          }
        : {
            json: {
              sourceAcronym: 'CEDARVS',
              termIri: iri,
              termLabel: 'Study Type',
              totalCount: 4,
              descendantCount: 4,
            },
          },
    );
  });
  await openPicker(page);
  await page.evaluate(() => {
    const host = window as unknown as { picks: string[] };
    host.picks = [];
    document
      .querySelector('cedar-embeddable-term-picker')
      ?.addEventListener('selected', (event) =>
        host.picks.push((event as CustomEvent<{ version?: { id: string } }>).detail.version?.id ?? 'latest'),
      );
  });
  const picks = () => page.evaluate(() => (window as unknown as { picks: string[] }).picks);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.tab').nth(3).click();
  await expect(picker.locator('.tab').nth(3)).toHaveAttribute('aria-selected', 'true');
  const row = picker.locator('.row.pick', { hasText: 'Study Type' });
  await row.click();
  // Unpinned, the constraint records no release, so nothing is asked.
  expect(asked).toHaveLength(0);

  await row.locator('button.of').click();
  await picker.locator('.release').nth(2).click();
  const blocked = picker.locator('.picker > .blocked');
  await expect(blocked).toHaveText('Checking whether this release contains the term.');
  expect(asked.map((query) => [query.get('term_iri'), query.get('version_id'), query.get('kind')])).toEqual([
    [iri, 'hash-old', 'valueSet'],
  ]);
  answer();
  await expect(blocked).toContainText('does not contain');
  await expect(row).toHaveClass(/marked/);
  await expect(picker.locator('.selection-detail button.use')).toBeDisabled();
  await row.dblclick();
  expect(await picks()).toEqual([]);

  // A release that holds it is asked in turn, lifts the refusal, and is the release recorded.
  await picker.locator('.release').nth(1).click();
  await expect(blocked).toHaveCount(0);
  expect(asked.map((query) => query.get('version_id'))).toEqual(['hash-old', 'hash-mid']);
  await picker.locator('.selection-detail button.use').click();
  await expect.poll(picks).toEqual(['hash-mid']);
});

test('authors a constraint set in compact tables and applies it as one event', async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await stubHierarchy(page, () => null);
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker').evaluate((node) => {
    const picker = node as HTMLElement & { selectionMode: string; constraintSet: object };
    picker.selectionMode = 'constraints';
    picker.constraintSet = {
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
    picker.addEventListener('constraintsSelected', (event) => {
      (window as unknown as { applied: unknown }).applied = (event as CustomEvent).detail;
    });
  });
  const picker = page.locator('cedar-embeddable-term-picker');
  await expect(picker.locator('cetp-constraint-table')).toBeVisible();
  await expect(picker.getByRole('searchbox')).toBeVisible();
  await expect(picker.getByRole('button', { name: /^(Select|Preview choices|Value Set Workbench)$/ })).toHaveCount(0);
  await search(page, 'melanoma');
  await picker.locator('.rowhead').first().click();
  await picker.locator('.child.pick').first().click();
  await picker.locator('.hierarchy-choice').getByRole('button', { name: 'Select term', exact: true }).click();
  await expect(picker.locator('.constraint-table').first().locator('tbody tr:not(.constraint-details)')).toHaveCount(2);
  // The 24px minimum target plus compact cell insets and the rule makes this short row 29px.
  await expect(picker.locator('.constraint-table td').first()).toHaveCSS('height', '29px');
  await expect(picker.locator('.constraint-table td').first()).toHaveCSS('padding-top', '2px');
  await expect(
    picker.locator('.constraint-table tbody tr:not(.constraint-details)').last().locator('.hash'),
  ).toHaveAttribute('title', 'hash');
  await picker.locator('.constraint-toggle').last().click();
  const added = picker.locator('.constraint-details').last();
  await expect(added).toContainText('Identifier');
  await expect(added).toContainText('Source system');
  await expect(added.getByRole('spinbutton')).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Exclude a term', exact: true })).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Move constraint earlier' })).toHaveCount(0);
  await picker.getByRole('button', { name: 'Remove constraint 2', exact: true }).click();
  await expect(picker.locator('.constraint-table tbody tr:not(.constraint-details)')).toHaveCount(1);
  await picker.getByRole('button', { name: 'Done', exact: true }).click();
  const applied = await page.evaluate(
    () => (window as unknown as { applied: { constraints: unknown[]; actions: { action: string }[] } }).applied,
  );
  expect(applied.constraints).toHaveLength(1);
  expect(applied.actions).toEqual([]);
  await expect(picker.locator('.constraint-table .constraint-toggle')).toHaveCount(1);
  await expect(picker.getByRole('button', { name: /Replace constraint|Replace in table/ })).toHaveCount(0);
  await picker.screenshot({ path: '/tmp/ced-constraint-picker.png' });
});

test('two pickers keep their terminology endpoints separate', async ({ page }) => {
  const requests: { query: string; path: string }[] = [];
  await page.route('**/server-*/**', async (route) => {
    const body = route.request().postDataJSON();
    const path = new URL(route.request().url()).pathname;
    requests.push({ query: body.query, path });
    await route.fulfill({
      json: path.includes('/properties/')
        ? { totalCount: 0, request: { limit: 25, offset: 0 }, currentOffset: 0, items: [] }
        : { query: body.query, sources: [], results: {} },
    });
  });
  await openPicker(page);
  await page.evaluate(() => {
    document.querySelector('cedar-embeddable-term-picker')!.remove();
    for (const id of ['a', 'b']) {
      const picker = document.createElement('cedar-embeddable-term-picker') as HTMLElement & {
        terminologyBaseUrl: string;
      };
      picker.id = id;
      picker.terminologyBaseUrl = `${location.origin}/server-${id}/`;
      picker.setAttribute('selection-mode', 'constraint');
      document.body.append(picker);
    }
  });
  await page.locator('#a input[type=search]').fill('melanoma');
  await page.locator('#b input[type=search]').fill('carcinoma');
  await expect.poll(() => requests.some((r) => r.query === 'melanoma')).toBe(true);
  await expect.poll(() => requests.some((r) => r.query === 'carcinoma')).toBe(true);
  expect(requests.filter((r) => r.query === 'melanoma').every((r) => r.path.startsWith('/server-a/'))).toBe(true);
  expect(requests.filter((r) => r.query === 'carcinoma').every((r) => r.path.startsWith('/server-b/'))).toBe(true);
});

test('constraint table typography and actions follow the host styling contract', async ({ page }) => {
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker').evaluate((element) => {
    const picker = element as HTMLElement & { selectionMode: string; constraintSet: object };
    picker.selectionMode = 'constraints';
    picker.constraintSet = {
      constraints: [{ sourceType: 'ontology-term', sourceId: 'urn:test', sourceName: 'A term', ontologyId: 'TEST' }],
      actions: [],
    };
    picker.style.setProperty('--cetp-font-size', '16px');
    picker.style.setProperty('--cetp-color-primary', 'rgb(80, 20, 120)');
    picker.style.setProperty('--cetp-color-on-primary', 'rgb(255, 255, 200)');
  });
  await expect(page.locator('.constraint-table td').first()).toHaveCSS('font-size', '16px');
  await expect(page.locator('.constraint-kind')).toHaveCSS('font-size', '16px');
  // A section heading is the large step, which moves with the host's base as the others do.
  await expect(page.locator('.constraint-set h2')).toHaveCSS('font-size', '20px');
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCSS(
    'background-color',
    'rgb(80, 20, 120)',
  );
  await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCSS('color', 'rgb(255, 255, 200)');
  // The remove glyph sits on an unfilled button, so it takes the brand rather than the on-primary white.
  await expect(page.locator('.constraint-row-actions svg')).toHaveCSS('color', 'rgb(80, 20, 120)');
  // The shared minimum grows the hit area, while the icon and host-scaled text retain their sizes.
  const remove = page.getByRole('button', { name: 'Remove constraint 1', exact: true });
  await expect(remove).toHaveCSS('min-height', '24px');
  expect(await remove.boundingBox()).toMatchObject({ width: 24, height: 24 });
  expect(await remove.locator('svg').boundingBox()).toMatchObject({ width: 20, height: 20 });

  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.evaluate((element) => {
    (element as HTMLElement & { constraintSet: object }).constraintSet = {
      constraints: [
        { sourceType: 'ontology-branch', branchRootId: 'urn:test', branchRootName: 'A branch', sourceId: 'TEST' },
      ],
      actions: [],
    };
  });
  await picker.locator('.constraint-table .constraint-toggle').click();
  // Expanded body text follows the host's font size, rather than freezing its line at 21px.
  for (const size of [14, 16, 20]) {
    await picker.evaluate(
      (element, value) => (element as HTMLElement).style.setProperty('--cetp-font-size', `${value}px`),
      size,
    );
    await expect(picker.locator('.constraint-table dd').first()).toHaveCSS('font-size', `${size - 2}px`);
    await expect(picker.locator('.constraint-table dd').first()).toHaveCSS('line-height', `${(size - 2) * 1.5}px`);
  }
});

for (const language of ['en', 'hu']) {
  test(`constraint details reflow within narrow cells and restore the wide layout (${language})`, async ({ page }) => {
    await openPicker(page);
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.evaluate((element, language) => {
      const host = element as HTMLElement & { selectionMode: string; constraintSet: object };
      host.setAttribute('language', language);
      host.selectionMode = 'constraints';
      host.constraintSet = {
        constraints: [
          {
            sourceType: 'ontology-branch',
            sourceId: 'DOID',
            branchRootId: 'http://purl.obolibrary.org/obo/DOID_162',
            branchRootName: 'Malignant neoplasm and its descendants',
            iri: 'http://purl.obolibrary.org/obo/doid.owl',
            searchDepth: 0,
          },
        ],
        actions: [],
      };
    }, language);
    await picker.locator('.constraint-table .constraint-toggle').click();
    const details = picker.locator('.constraint-table dl');
    await expect(details.locator('dt').first()).toHaveText(language === 'hu' ? 'Ontológia' : 'Ontology');
    await expect(details.locator('dt').nth(4)).toHaveText(language === 'hu' ? 'Azonosító' : 'Identifier');
    const initialText = (await details.textContent())!;
    for (const size of [14, 20]) {
      await picker.evaluate((element, size) => {
        const host = element as HTMLElement;
        host.style.setProperty('--cetp-font-size', `${size}px`);
        host.style.setProperty('--cetp-font-family', size === 20 ? 'Georgia, serif' : '"CEDAR Roboto", sans-serif');
      }, size);
      for (const width of [900, 540, 375, 320, 900]) {
        await page.setViewportSize({ width, height: 1000 });
        const label = (await details.locator('dt').first().boundingBox())!;
        const value = (await details.locator('dd').first().boundingBox())!;
        const stacked = await details.evaluate((element) => {
          const container = element.closest('.details-content')!;
          return container.getBoundingClientRect().width <= 14 * parseFloat(getComputedStyle(container).fontSize);
        });
        if (stacked) {
          expect(value.y).toBeGreaterThanOrEqual(label.y + label.height);
          expect(value.width).toBeCloseTo((await details.boundingBox())!.width, 1);
        } else {
          expect(value.x).toBeGreaterThan(label.x + label.width);
          expect(value.y).toBeCloseTo(label.y, 1);
        }
        expect(value.width).toBeGreaterThan(0);
        expect(await details.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
        await expect(details).toHaveText(initialText);
        await expect(details.locator('dd').first()).toHaveCSS('line-height', `${(size - 2) * 1.5}px`);
        expect(await picker.locator('.constraint-row-actions button').boundingBox()).toMatchObject({
          width: 24,
          height: 24,
        });
      }
    }
  });
}

test("a constraint's name wraps beside its kind, and takes the line below only when a word needs it", async ({
  page,
}) => {
  await openPicker(page);
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.evaluate((element) => {
    const host = element as HTMLElement & { selectionMode: string; constraintSet: object };
    const branch = (name: string, maxDepth: number) => ({
      sourceType: 'ontology-branch',
      sourceId: 'DOID',
      branchRootId: `urn:${name}`,
      branchRootName: name,
      maxDepth,
    });
    host.selectionMode = 'constraints';
    host.constraintSet = {
      constraints: [branch('Malignant neoplasm of the skin and its folds', 0), branch('Pneumonoultramicroscopic', 0)],
      actions: [],
    };
  });
  const place = (index: number) =>
    picker
      .locator('.constraint-toggle')
      .nth(index)
      .evaluate((toggle) => {
        const kind = toggle.querySelector('.constraint-kind')!.getBoundingClientRect();
        const label = toggle.querySelector('.constraint-label')!.getBoundingClientRect();
        return {
          beside: label.left >= kind.right && label.top < kind.bottom,
          lines: Math.round(label.height / kind.height),
          inside: label.right <= toggle.getBoundingClientRect().right + 1,
        };
      });
  await page.setViewportSize({ width: 900, height: 800 });
  expect(await place(0)).toMatchObject({ beside: true, lines: 1 });
  await page.setViewportSize({ width: 460, height: 800 });
  const wrapped = await place(0);
  expect(wrapped).toMatchObject({ beside: true, inside: true });
  expect(wrapped.lines).toBeGreaterThan(1);
  expect(await place(1)).toMatchObject({ beside: false, inside: true });
});

test('the ring on the retired-terms box fits the box', async ({ page }) => {
  await openPicker(page);
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.evaluate((element) => {
    const host = element as HTMLElement & { selectionMode: string; constraintSet: object };
    host.selectionMode = 'constraints';
    host.constraintSet = {
      constraints: [{ sourceType: 'ontology-term', sourceId: 'urn:test', sourceName: 'A term', ontologyId: 'TEST' }],
      actions: [],
    };
  });
  const box = (await picker.getByRole('checkbox', { name: 'Include retired / obsolete terms' }).boundingBox())!;
  expect(box.height).toBeCloseTo(box.width, 0);
});

test('in a host of fixed height the table fills it, and an answer of any length leaves it one size', async ({
  page,
}) => {
  // The same sources as the short answer, so the one difference between the two is how many rows.
  const many = {
    sources: MELANOMA.sources,
    results: {
      class: results(
        Array.from({ length: 25 }, (_, i) => classHit('NCIT', `melanoma ${String(i).padStart(2, '0')}`)),
        { totalCount: 25, distinctLabelCount: 25 },
      ),
    },
  };
  await stubSearch(page, (body) => (body.query === 'melanomas' ? many : MELANOMA));
  await page.goto('/?mode=constraints');
  // The designer's dialog gives the picker the room it has; this host does the same.
  await page.evaluate(() => {
    const element = document.querySelector('cedar-embeddable-term-picker') as HTMLElement;
    element.style.height = '640px';
  });
  await page.locator('cedar-embeddable-term-picker .picker').waitFor();
  await search(page, 'melanoma');
  const listed = page.locator('cedar-embeddable-term-picker .results');
  const footer = page.locator('cedar-embeddable-term-picker .actions');
  const host = await page.locator('cedar-embeddable-term-picker').boundingBox();
  const few = await listed.boundingBox();
  // Two rows, and the list still takes the room down to the footer, which sits at the host's foot.
  const foot = await footer.boundingBox();
  expect(Math.round(foot!.y + foot!.height)).toBe(Math.round(host!.y + host!.height));

  await page.locator('cedar-embeddable-term-picker .search input[type=search]').fill('melanomas');
  await expect(page.locator('cedar-embeddable-term-picker .rowhead')).toHaveCount(25);
  expect(await listed.boundingBox()).toEqual(few);
  expect(await footer.boundingBox()).toEqual(foot);
});

for (const width of [375, 1440]) {
  test(`release controls remain reachable above the footer in a bounded host at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 375 ? 667 : 1000 });
    await stubReleasesAndTree(page);
    await page.goto('/?mode=constraints');
    await page.locator('cedar-embeddable-term-picker .picker').waitFor();
    // Match the Designer's fixed-height flex dialog and its retained heading.
    await page.locator('cedar-embeddable-term-picker').evaluate((element) => {
      const dialog = document.createElement('div');
      dialog.style.cssText =
        'position:fixed;inset:5vh 24px;height:90vh;display:flex;flex-direction:column;overflow:auto;background:white';
      const heading = document.createElement('div');
      heading.style.cssText = 'flex:0 0 86px';
      heading.textContent = 'Controlled-term constraints';
      element.before(dialog);
      dialog.append(heading, element);
      (element as HTMLElement).style.cssText = 'flex:1 1 auto;min-height:0';
      (element as HTMLElement & { termTypes: string[] }).termTypes = ['ontology', 'class', 'branch', 'valueSet'];
    });
    await search(page, 'melanoma');
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.locator('.rowhead').first().click();
    await expect(picker.getByRole('heading', { name: 'Term details', exact: true })).toHaveCount(0);
    for (const tab of ['Terms', 'Branches', 'Ontologies']) {
      await picker.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
      const panel = picker.getByRole('tabpanel', { name: new RegExp(`^${tab}`) });
      await panel.waitFor();
      // Each tab keeps its own open group, so the branch group is opened on its own tab.
      if (tab === 'Branches') await panel.locator('.rowhead').first().click();
      const release = panel.locator('button.of').first();
      await release.scrollIntoViewIfNeeded();
      const box = (await release.boundingBox())!;
      const content = (await picker.locator('.picker').boundingBox())!;
      const footer = (await picker.locator('.actions').boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(content.y);
      expect(box.y + box.height).toBeLessThanOrEqual(Math.min(content.y + content.height, footer.y));
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(release).toHaveAttribute('aria-expanded', 'true');
      if (width === 375) {
        await expect(panel.locator('.release').first()).toBeAttached();
        const unusedSpace = await picker.evaluate((element) => {
          const content = element.shadowRoot!.querySelector<HTMLElement>('.picker')!;
          const results = element.shadowRoot!.querySelector<HTMLElement>('.results')!;
          content.scrollTop = content.scrollHeight;
          return (
            content.getBoundingClientRect().bottom -
            results.getBoundingClientRect().bottom -
            parseFloat(getComputedStyle(content).paddingBottom)
          );
        });
        expect(unusedSpace).toBeLessThanOrEqual(1);
      }
      await release.click();
      await expect(release).toHaveAttribute('aria-expanded', 'false');
    }
  });
}

const RELEASES = [
  { id: 'hash-c-0123456789abcdef', effectiveDate: '2026-07-01', declaredVersion: '26.07d' },
  { id: 'hash-b-0123456789abcdef', effectiveDate: '2026-06-03', declaredVersion: '26.06e' },
  { id: 'hash-a-0123456789abcdef', effectiveDate: '2026-05-06' },
];

/** Answers the search, NCIT's three releases, and a tree with a parent and two children. */
async function stubReleasesAndTree(page: import('@playwright/test').Page): Promise<void> {
  await stubSearch(page, (body) =>
    body.includeVersions
      ? {
          sources: [
            source('NCIT', {
              name: 'National Cancer Institute Thesaurus',
              versionCount: 3,
              declaredVersion: '26.07d',
              versions: RELEASES,
            }),
          ],
          results: { ontology: results([]) },
        }
      : MELANOMA,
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

test("a tree's twists and terms, a row's release count and a release are each a 24px target", async ({ page }) => {
  await stubReleasesAndTree(page);
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.rowhead').first().click();
  const ncit = picker.locator('.child', { hasText: 'NCIT' });
  await ncit.click();
  const nodes = picker.locator('.tree .node');
  await expect(nodes).toHaveCount(4);

  // The rows stand 24px apart, and each twist and term fills its row's height.
  const tops = await nodes.evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().top));
  for (const [index, top] of tops.entries()) if (index) expect(top - tops[index - 1]).toBeCloseTo(24, 1);
  for (const twist of await picker.locator('.tree button.twist').all())
    expect(await twist.boundingBox()).toMatchObject({ width: 24, height: 24 });
  for (const term of await picker.locator('.tree button.term').all())
    expect((await term.boundingBox())!.height).toBe(24);
  // A leaf's empty twist keeps the width, so terms at one depth start at one place.
  const starts = await picker
    .locator('.tree .term[aria-level="3"]')
    .evaluateAll((terms) => terms.map((term) => term.getBoundingClientRect().left));
  expect(starts).toHaveLength(2);
  expect(starts[0]).toBe(starts[1]);
  // The glyph and the label are the sizes they were.
  expect(await picker.locator('.tree button.twist svg').first().boundingBox()).toMatchObject({ width: 16, height: 16 });
  await expect(picker.locator('.tree button.term').first()).toHaveCSS('font-size', '12px');

  const count = ncit.locator('button.of');
  expect((await count.boundingBox())!.height).toBe(24);
  await expect(count).toHaveCSS('font-size', '12px');
  // The caret is drawn in the count's own colour, so it shows on the row's ground.
  const countColor = await count.evaluate((button) => getComputedStyle(button).color);
  await expect(count.locator('.caret svg')).toHaveCSS('color', countColor);
  // A row with no history to open keeps an empty cell, which takes no height.
  await picker.locator('.tab').nth(2).click();
  const empty = await picker.locator('.row.pick', { hasText: 'MELO' }).locator('span.of').boundingBox();
  expect(empty?.height ?? 0).toBe(0);

  await picker.locator('.tab').first().click();
  await ncit.locator('button.of').click();
  const releases = picker.locator('.history button.release');
  await expect(releases).toHaveCount(3);
  const boxes = await releases.evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return { top: box.top, height: box.height };
    }),
  );
  for (const [index, box] of boxes.entries()) {
    expect(box.height).toBe(24);
    if (index) expect(box.top - boxes[index - 1].top).toBeCloseTo(24, 1);
  }
  await expect(releases.first()).toHaveCSS('font-size', '12px');
});

for (const width of [375, 320]) {
  test(`at ${width}px release columns wrap under their headings, and the history does not scroll sideways`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubReleasesAndTree(page);
    await openPicker(page);
    await search(page, 'melanoma');
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.locator('.rowhead').first().click();
    await picker.locator('.child', { hasText: 'NCIT' }).locator('button.of').click();
    await expect(picker.locator('.history button.release')).toHaveCount(3);

    const history = picker.locator('.history');
    expect(await history.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
    const box = (locator: import('@playwright/test').Locator) =>
      locator.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      });
    const release = picker.locator('.history button.release').first();
    const head = picker.locator('.releases-head');
    await expect(release.locator('.provider')).toHaveText('BioPortal');
    for (const selector of ['.declared', '.provider', '.date', '.hash']) {
      const cell = await box(release.locator(selector));
      expect(cell.left).toBeCloseTo((await box(head.locator(selector))).left, 0);
      expect(cell.right).toBeLessThanOrEqual((await box(release)).right);
    }
    expect((await box(release.locator('.date'))).top).toBeGreaterThanOrEqual(
      (await box(release.locator('.declared'))).bottom,
    );
  });
}

test('at an ordinary width a release keeps its five columns on one line', async ({ page }) => {
  await stubReleasesAndTree(page);
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.rowhead').first().click();
  await picker.locator('.child', { hasText: 'NCIT' }).locator('button.of').click();
  const release = picker.locator('.history button.release').first();
  await expect(release).toBeVisible();
  const cells = await release.locator('.declared, .provider, .date, .hash, .tag').evaluateAll((parts) =>
    parts.map((part) => {
      const rect = part.getBoundingClientRect();
      return { left: rect.left, middle: rect.top + rect.height / 2 };
    }),
  );
  expect(cells).toHaveLength(5);
  for (const [index, cell] of cells.entries()) {
    expect(Math.abs(cell.middle - cells[0].middle)).toBeLessThan(1);
    if (index) expect(cell.left).toBeGreaterThan(cells[index - 1].left);
  }
});

test("a value set's line carries its whole text as a title", async ({ page }) => {
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      valueSet: results([
        {
          type: 'valueSet',
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          termBaseIri: 'http://ncit/C-melanoma-stage',
          termBaseLabel: 'Melanoma Clinical Stage Value Set',
          termCount: 12,
          matchedTerms: [
            { termIri: 'http://ncit/C-stage-1', termLabel: 'Stage I Cutaneous Melanoma' },
            { termIri: 'http://ncit/C-stage-2', termLabel: 'Stage II Cutaneous Melanoma' },
          ],
        },
      ]),
    },
  }));
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');

  // The line's title is the line: the name, the source, then the terms that matched. The tab is
  // waited for, since the list redraws a moment after the click and the ontologies' rows match too.
  await picker.locator('.tab').nth(3).click();
  await expect(picker.locator('.tab').nth(3)).toHaveAttribute('aria-selected', 'true');
  const line = picker.locator('.row.pick > .grow.ellipsis');
  await expect(line).toHaveAttribute(
    'title',
    'Melanoma Clinical Stage Value Set NCIT · Stage I Cutaneous Melanoma, Stage II Cutaneous Melanoma',
  );
  // The name keeps its own title.
  await expect(line.locator('.title')).toHaveAttribute('title', 'Melanoma Clinical Stage Value Set');
});

/**
 * Whether a title holds the whole of what an element shows. A row sets its parts apart by margins,
 * so its text joins with no space where its title has one, and the two are compared without spaces.
 * The text is the rendered text, which leaves out what a row draws only at another width.
 */
async function titleHoldsText(element: Locator): Promise<void> {
  const [title, text] = await element.evaluate((node) => [
    node.getAttribute('title') ?? '',
    (node as HTMLElement).innerText,
  ]);
  expect(title.replace(/\s+/g, '')).toBe(text.replace(/\s+/g, ''));
}

test("a term row's source name carries its whole text as a title", async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.rowhead').first().click();

  const row = picker.locator('.child', { hasText: 'NCIT' }).locator('.grow.ellipsis');
  const name = row.locator('.dim').first();
  await expect(name).toHaveText('· National Cancer Institute Thesaurus');
  await expect(name).toHaveAttribute('title', 'National Cancer Institute Thesaurus');
  // The line's title holds the separator the name's own title leaves out.
  await expect(row).toHaveAttribute('title', 'NCIT · National Cancer Institute Thesaurus');
  await titleHoldsText(row);
  // Not read after the row's name: the button's description is only the words that say it is selected.
  await expect(row).not.toHaveAccessibleDescription(/Thesaurus/);
});

test("a branch row's line carries its whole text as a title", async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.tab').nth(1).click();
  await expect(picker.locator('.tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await picker.locator('.rowhead').first().click();

  const ncit = picker.locator('.child', { hasText: 'NCIT' }).locator('.grow.ellipsis');
  await expect(ncit).toHaveAttribute('title', 'NCIT · National Cancer Institute Thesaurus');
  await titleHoldsText(ncit);
  await expect(ncit.locator('.dim').first()).toHaveAttribute('title', 'National Cancer Institute Thesaurus');
  // A twin's line holds what tells it apart, and a source with no name of its own is named by its acronym.
  const twin = picker.locator('.child', { hasText: 'Neuroendocrine Tumors' }).locator('.grow.ellipsis');
  await expect(twin).toHaveAttribute('title', 'RH-MESH · RH-MESH · under Neuroendocrine Tumors');
  await titleHoldsText(twin);
});

test("an ontology row's line carries its whole text as a title", async ({ page }) => {
  await stubSearch(page, () => MELANOMA);
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.tab').nth(2).click();
  await expect(picker.locator('.tab').nth(2)).toHaveAttribute('aria-selected', 'true');

  const melo = picker.locator('.row.pick', { hasText: 'MELO' }).locator('.opens');
  await expect(melo).toHaveAttribute('title', 'Melanoma Ontology MELO');
  await titleHoldsText(melo);
  const ncit = picker.locator('.row.pick', { hasText: 'NCIT' }).locator('.opens');
  await expect(ncit).toHaveAttribute('title', 'National Cancer Institute Thesaurus NCIT');
  await titleHoldsText(ncit);
  await expect(ncit).not.toHaveAccessibleDescription(/Thesaurus/);
});

test('at 320 CSS px a branch row keeps its full source name and descendant count', async ({ page }) => {
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      branch: results([branchHit('NCIT', 'Melanoma', 'Melanocytic Neoplasm', 321)], { distinctLabelCount: 1 }),
    },
  }));
  // The host page's own gutter would leave the picker narrower than the viewport.
  await page.addInitScript(() =>
    document.addEventListener('DOMContentLoaded', () => (document.body.style.margin = '0')),
  );
  const picker = page.locator('cedar-embeddable-term-picker');
  const row = picker.locator('.child', { hasText: 'NCIT' });
  /** Where the source name sits in its row, and whether the name and the count show whole. */
  const measured = () =>
    row.evaluate((child) => {
      const line = child.querySelector('.grow')!.getBoundingClientRect();
      const name = child.querySelector('.name')!;
      const box = name.getBoundingClientRect();
      const count = child.querySelector(':scope > .meta')!;
      return {
        width: box.width,
        em: parseFloat(getComputedStyle(name).fontSize),
        inside: box.left >= line.left && box.right <= line.right + 1,
        nameWhole: getComputedStyle(name).overflowX !== 'hidden' || name.scrollWidth <= name.clientWidth,
        countWhole: count.scrollWidth <= count.clientWidth,
      };
    });

  await page.setViewportSize({ width: 320, height: 800 });
  await openPicker(page);
  await search(page, 'melanoma');
  await picker.locator('.tab').nth(1).click();
  await expect(picker.locator('.tab').nth(1)).toHaveAttribute('aria-selected', 'true');
  await picker.locator('.rowhead').first().click();
  // The complete source name and count wrap inside the row, and their tooltips remain available.
  const narrow = await measured();
  expect(narrow.width).toBeGreaterThanOrEqual(2.5 * narrow.em - 1);
  expect(narrow.inside).toBe(true);
  expect(narrow.nameWhole).toBe(true);
  expect(narrow.countWhole).toBe(true);
  await expect(row.locator(':scope > .meta')).toHaveAttribute('title', '321 descendants');

  // Where there is room, both show whole, as before.
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await measured()).nameWhole).toBe(true);
  expect((await measured()).countWhole).toBe(true);
});

test("a row's name sets the acronym apart from the words before it", async ({ page }) => {
  await stubSearch(page, () => ({
    ...MELANOMA,
    results: {
      ...MELANOMA.results,
      valueSet: results([
        {
          type: 'valueSet',
          sourceSystem: 'bioportal',
          sourceAcronym: 'NCIT',
          termBaseIri: 'http://ncit/C-melanoma-stage',
          termBaseLabel: 'Melanoma Clinical Stage Value Set',
          termCount: 12,
        },
      ]),
    },
  }));
  await openPicker(page);
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');

  // A margin sets them apart on screen and an unseen space sets them apart in the name, which read
  // "Melanoma OntologyMELO" without it.
  const coded = picker.locator('.rowhead', { hasText: '6188' });
  await expect(coded).toHaveAccessibleName('HIV disease 6188 in 1 ontology');

  await picker.locator('.tab').nth(2).click();
  await expect(picker.locator('.tab').nth(2)).toHaveAttribute('aria-selected', 'true');
  await expect(picker.locator('.row.pick', { hasText: 'MELO' }).locator('.grow')).toHaveAccessibleName(
    'Melanoma Ontology MELO',
  );
  await expect(picker.locator('.row.pick', { hasText: 'NCIT' }).locator('.grow')).toHaveAccessibleName(
    'National Cancer Institute Thesaurus NCIT',
  );

  await picker.locator('.tab').nth(3).click();
  await expect(picker.locator('.tab').nth(3)).toHaveAttribute('aria-selected', 'true');
  await expect(picker.locator('.row.pick > .grow')).toHaveAccessibleName('Melanoma Clinical Stage Value Set NCIT');
});

test("a narrowing candidate's name carries its whole text as a title", async ({ page }) => {
  await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches'
      ? {
          sources: [
            source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
            source('BERO', { name: 'Biological and Environmental Research Ontology' }),
          ],
          results: { ontology: results([ontologyHit('NCIT', 950, false), ontologyHit('BERO', 782, false)]) },
        }
      : MELANOMA,
  );
  await openPicker(page);
  await search(page, 'melanoma');
  await page.locator('cedar-embeddable-term-picker .filter-chip > button').first().click();

  const candidates = page.locator('cedar-embeddable-term-picker .candidate');
  await expect(candidates).toHaveCount(2);
  for (const [acronym, name] of [
    ['NCIT', 'National Cancer Institute Thesaurus'],
    ['BERO', 'Biological and Environmental Research Ontology'],
  ]) {
    const shown = candidates.filter({ hasText: acronym }).locator('.dim.ellipsis');
    await expect(shown).toHaveText(name);
    await expect(shown).toHaveAttribute('title', name);
  }
  // The box's name is the row's words, the name said once.
  await expect(candidates.first().locator('input[type=checkbox]')).toHaveAccessibleName(
    'NCIT National Cancer Institute Thesaurus 950 Terms matching “melanoma”',
  );
});

test('the narrowing panel follows its chip when the picker scrolls within its own shadow root', async ({ page }) => {
  await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches'
      ? {
          sources: [source('NCIT', { name: 'National Cancer Institute Thesaurus' })],
          results: { ontology: results([ontologyHit('NCIT', 950, false)]) },
        }
      : MELANOMA,
  );
  await page.goto('/?mode=constraints');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.picker').waitFor();
  // A host of fixed height, as the designer's dialog is, leaves the picker to scroll within itself.
  await picker.evaluate((host) => ((host as HTMLElement).style.height = '260px'));
  await search(page, 'melanoma');
  await picker.locator('.filter-chip button').first().click();
  await expect(picker.locator('.filter-popover .candidate')).toHaveCount(1);
  const scroller = picker.locator('.picker');
  const offset = () =>
    picker.evaluate((host) => {
      const chip = host.shadowRoot!.querySelector('.filter-chip')!.getBoundingClientRect();
      const panel = host.shadowRoot!.querySelector('.filter-popover')!.getBoundingClientRect();
      return { chip: chip.bottom, gap: panel.top - chip.bottom };
    });
  const before = await offset();
  // The click scrolled the chip into view first, by an amount each engine decides, so the picker
  // scrolls on by a known distance from wherever that left it.
  const scrolled = await scroller.evaluate((element) => {
    const from = element.scrollTop;
    element.scrollTop = from + 40 <= element.scrollHeight - element.clientHeight ? from + 40 : from - 40;
    return element.scrollTop - from;
  });
  expect(scrolled).not.toBe(0);
  await expect.poll(async () => (await offset()).chip).toBeCloseTo(before.chip - scrolled, 0);
  await expect.poll(async () => (await offset()).gap).toBeCloseTo(before.gap, 1);
});

test("the table keeps its layout when a host replaces the element's classes", async ({ page }) => {
  await page.goto('/?mode=constraints');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.picker').waitFor();
  await picker.evaluate((host) => host.setAttribute('class', 'host-styled'));
  await expect(picker).toHaveCSS('display', 'flex');
  await expect(picker).toHaveCSS('flex-direction', 'column');
});

test('the narrowing panel keeps inside a dialog, clear of Cancel and Done', async ({ page }) => {
  const many = Array.from({ length: 30 }, (_, i) => `ONT${i}`);
  await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches'
      ? {
          sources: many.map((acronym) => source(acronym, { name: `Ontology ${acronym}` })),
          results: { ontology: results(many.map((acronym, i) => ontologyHit(acronym, 900 - i, false))) },
        }
      : MELANOMA,
  );
  await page.goto('/?mode=constraints');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.picker').waitFor();
  // The box a host puts the picker in: shorter and narrower than the window.
  await picker.evaluate((element) => {
    const dialog = document.createElement('div');
    dialog.className = 'host-dialog';
    dialog.style.cssText = 'position:fixed;inset:60px 200px;overflow:auto;display:flex;flex-direction:column';
    element.before(dialog);
    dialog.append(element);
    element.style.flex = '1 1 auto';
    element.style.minHeight = '0';
  });
  await search(page, 'melanoma');
  await picker.locator('.filter-chip button').first().click();
  const panel = picker.locator('.filter-popover');
  await expect(panel.locator('.candidate').first()).toBeVisible();
  const [dialog, footer, box] = [
    (await page.locator('.host-dialog').boundingBox())!,
    (await picker.locator('footer.actions').boundingBox())!,
    (await panel.boundingBox())!,
  ];
  expect(footer.y + footer.height).toBeLessThanOrEqual(dialog.y + dialog.height + 1);
  expect(box.y).toBeGreaterThanOrEqual(dialog.y);
  expect(box.y + box.height).toBeLessThanOrEqual(footer.y);
  expect(box.x).toBeGreaterThanOrEqual(dialog.x);
  expect(box.x + box.width).toBeLessThanOrEqual(dialog.x + dialog.width);
  // Its own buttons are in view, with the list scrolling above them.
  await expect(panel.locator('footer .primary')).toBeInViewport({ ratio: 1 });
});

test('the narrowing panel opens on the side of its chip that has more room, and is given that room', async ({
  page,
}) => {
  await stubSearch(page, (body) =>
    body.ontologyOrder === 'matches'
      ? {
          sources: [
            source('NCIT', { name: 'National Cancer Institute Thesaurus' }),
            source('BERO', { name: 'Biological and Environmental Research Ontology' }),
          ],
          results: { ontology: results([ontologyHit('NCIT', 950, false), ontologyHit('BERO', 782, false)]) },
        }
      : MELANOMA,
  );
  await page.goto('/?mode=constraints');
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.locator('.picker').waitFor();
  await search(page, 'melanoma');
  const chip = picker.locator('.filter-chip');
  const panel = picker.locator('.filter-popover');
  /** The chip, the panel, the room the panel was given, and the room each side of the chip has. */
  const placed = () =>
    picker.evaluate((host) => {
      const chip = host.shadowRoot!.querySelector('.filter-chip')!.getBoundingClientRect();
      const panel = host.shadowRoot!.querySelector<HTMLElement>('.filter-popover')!;
      const gap = parseFloat(getComputedStyle(panel).getPropertyValue('--cedar-space-2'));
      const box = panel.getBoundingClientRect();
      return {
        chip: { top: chip.top, bottom: chip.bottom },
        panel: { top: box.top, bottom: box.bottom },
        given: parseFloat(panel.style.getPropertyValue('--_cetp-popover-available')),
        above: chip.top - 2 * gap,
        // The panel ends above Cancel and Done where they are in the window's lower part.
        below: innerHeight - chip.bottom - 2 * gap,
        clear: host.shadowRoot!.querySelector('footer.actions')!.getBoundingClientRect().top - chip.bottom - 2 * gap,
        gap,
      };
    });

  // An ordinary window leaves more room under the chip, and the panel hangs there as before.
  await chip.locator('button').first().click();
  await expect(panel.locator('.candidate')).toHaveCount(2);
  const under = await placed();
  expect(under.below).toBeGreaterThan(under.above);
  expect(under.panel.top).toBeCloseTo(under.chip.bottom + under.gap, 1);
  expect(under.given).toBeCloseTo(Math.min(under.below, under.clear), 1);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);

  // A short window leaves more room over the chip. The panel stands on the chip, whole.
  await page.setViewportSize({ width: 640, height: 400 });
  await chip.locator('button').first().click();
  await expect(panel.locator('.candidate')).toHaveCount(2);
  const over = await placed();
  expect(over.above).toBeGreaterThan(over.below);
  expect(over.panel.bottom).toBeCloseTo(over.chip.top - over.gap, 1);
  expect(over.panel.top).toBeGreaterThanOrEqual(over.gap);
  expect(over.given).toBeCloseTo(over.above, 1);
  await expect(panel.getByRole('button', { name: 'Apply', exact: true })).toBeInViewport({ ratio: 1 });

  // A resize that returns the room below moves the panel back under the chip.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect.poll(async () => (await placed()).panel.top).toBeGreaterThan((await placed()).chip.bottom);
});

for (const mode of ['constraints', 'constraint']) {
  test(`a result's row, history and detail each take a row of the results grid, ${mode}`, async ({ page }) => {
    await stubReleasesAndTree(page);
    await page.goto(`/?mode=${mode}`);
    // A table host of fixed height leaves the grid spare height to share among its rows.
    await page.evaluate(() => {
      (document.querySelector('cedar-embeddable-term-picker') as HTMLElement).style.height = '900px';
    });
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.locator('.picker').waitFor();
    await search(page, 'melanoma');
    await picker.locator('.tab').nth(2).click();
    const rows = picker.locator('.row.pick');
    await rows.filter({ hasText: 'NCIT' }).locator('button.of').click();
    await expect(picker.locator('.history button.release')).toHaveCount(3);
    await rows.filter({ hasText: 'MELO' }).locator(':scope > .meta.inline').click();
    await expect(picker.locator('.selection-detail')).toHaveCount(1);

    // Each list item spans as many rows as it holds boxes, and none of them overlaps the one before.
    const laid = await picker.evaluate((host) =>
      [...host.shadowRoot!.querySelectorAll('.results > .hits > .hit')].map((item) => {
        const boxes = [...item.children].flatMap((child) =>
          getComputedStyle(child).display === 'contents' ? [...child.children] : [child],
        );
        return {
          span: getComputedStyle(item).gridRowStart,
          boxes: boxes.map((box) => {
            const rect = box.getBoundingClientRect();
            return { top: rect.top, bottom: rect.bottom };
          }),
        };
      }),
    );
    // MELO with its detail, then NCIT with its history.
    expect(laid.map((item) => item.span)).toEqual(['span 2', 'span 2']);
    for (const item of laid) expect(item.boxes).toHaveLength(Number(item.span.split(' ')[1]));
    const boxes = laid.flatMap((item) => item.boxes);
    for (const [index, box] of boxes.entries())
      if (index) expect(box.top).toBeGreaterThanOrEqual(boxes[index - 1].bottom - 0.5);
  });
}

for (const [outcome, said] of [
  [
    'failed',
    'The releases could not be read. The terminology server answered 500. Close and reopen the list to try again.',
  ],
  ['brought none', 'The terminology server lists no releases of NCIT.'],
] as const) {
  test(`a release history whose read ${outcome} says so in its panel, and reopening reads it again`, async ({
    page,
  }) => {
    let reads = 0;
    await stubSearch(page, (body) =>
      body.includeVersions
        ? {
            sources: [
              source('NCIT', {
                name: 'National Cancer Institute Thesaurus',
                versionCount: 3,
                versions: reads === 1 && outcome === 'brought none' ? [] : RELEASES,
              }),
            ],
            results: { ontology: results([]) },
          }
        : MELANOMA,
    );
    await page.route('**/search', async (route) => {
      if (!route.request().postDataJSON().includeVersions) return route.fallback();
      reads += 1;
      if (reads === 1 && outcome === 'failed') return route.fulfill({ status: 500, body: '' });
      return route.fallback();
    });
    await page.goto('/?mode=constraints');
    await search(page, 'melanoma');
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.getByRole('tab', { name: /^Ontologies/ }).click();
    const row = picker.locator('.results > .hits > .hit', { hasText: 'NCIT' });
    const count = row.locator('button.of');
    await count.click();
    const history = row.locator('.history');
    await expect(history).toHaveText(said);
    // The search itself succeeded, so the notices above the results say nothing of the history.
    await expect(picker.locator('.notice', { hasText: /500|releases/ })).toHaveCount(0);
    await count.click();
    await count.click();
    await expect(history.locator('button.release')).toHaveCount(3);
    expect(reads).toBe(2);
  });
}

for (const width of [375, 1440]) {
  test(`loaded ontology releases remain visible among many results at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const others = Array.from({ length: 30 }, (_, i) => `OTHER${i}`);
    await stubSearch(page, (body) =>
      body.includeVersions
        ? {
            sources: [
              source('NCIT', { name: 'National Cancer Institute Thesaurus', versionCount: 3, versions: RELEASES }),
            ],
            results: { ontology: results([]) },
          }
        : {
            sources: [...MELANOMA.sources, ...others.map((id) => source(id, { name: `Other ontology ${id}` }))],
            results: {
              ontology: results([ontologyHit('NCIT', 950, false), ...others.map((id) => ontologyHit(id, 10, false))]),
            },
          },
    );
    let releaseHistory!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseHistory = resolve;
    });
    await page.route('**/search', async (route) => {
      if (route.request().postDataJSON().includeVersions) await held;
      await route.fallback();
    });
    try {
      await page.goto('/?mode=constraints');
      await search(page, 'melanoma');
      const picker = page.locator('cedar-embeddable-term-picker');
      await picker.getByRole('tab', { name: /^Ontologies/ }).click();
      const first = picker.locator('.results > .hits > .hit').first();
      await first.locator('button.of').click();
      const history = first.locator('.history');
      await expect(history).toContainText('Reading the releases');
      await expect(history.locator('.releases-head')).toHaveCount(0);
      releaseHistory();
      const releases = history.locator('button.release');
      await expect(releases).toHaveCount(3);
      await expect(history.locator('.releases-count')).toContainText('3 releases');
      for (const release of await releases.all()) {
        await release.scrollIntoViewIfNeeded();
        const box = (await release.boundingBox())!;
        const bounds = (await history.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(24);
        expect(box.y).toBeGreaterThanOrEqual(bounds.y);
        expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height + 1);
        expect(
          await release.evaluate((element) => {
            const box = element.getBoundingClientRect();
            const root = element.getRootNode() as ShadowRoot;
            const receiver = root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return element.contains(receiver) ? 'target' : (receiver?.outerHTML ?? 'none');
          }),
        ).toBe('target');
      }
      const next = (await picker.locator('.results > .hits > .hit').nth(1).boundingBox())!;
      const bounds = (await history.boundingBox())!;
      expect(next.y).toBeGreaterThanOrEqual(bounds.y + bounds.height - 1);
      await releases.nth(1).click();
      await expect(releases.nth(1)).toHaveClass(/on/);
    } finally {
      releaseHistory();
    }
  });
}

test('phone source rows expose full names, providers, descendant counts and versions', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  await stubReleasesAndTree(page);
  await page.goto('/?mode=constraints');
  await search(page, 'melanoma');
  const picker = page.locator('cedar-embeddable-term-picker');
  for (const tab of ['Terms', 'Branches']) {
    await picker.getByRole('tab', { name: new RegExp(`^${tab}`) }).click();
    await picker.getByRole('tabpanel', { name: new RegExp(`^${tab}`) }).waitFor();
    const group = picker.locator('.row.group').first();
    if (!(await group.locator('.children').count())) await group.locator('.rowhead').click();
    const row = group.locator('.child').filter({ hasText: 'NCIT' }).first();
    await row.scrollIntoViewIfNeeded();
    await expect(row).toContainText('National Cancer Institute Thesaurus');
    await expect(row).toContainText('26.07d');
    if (tab === 'Branches') await expect(row).toContainText('321 descendants');
    const clipped = await row.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return [...element.querySelectorAll('.name, .from, :scope > .meta.inline, :scope > .version')].flatMap((part) => {
        const range = document.createRange();
        range.selectNodeContents(part);
        return [...range.getClientRects()]
          .filter(
            (rect) =>
              rect.width &&
              (rect.left < bounds.left - 1 ||
                rect.right > bounds.right + 1 ||
                rect.top < bounds.top - 1 ||
                rect.bottom > bounds.bottom + 1),
          )
          .map(() => part.textContent);
      });
    });
    expect(clipped).toEqual([]);
    await expect(row.locator('button.of')).toBeInViewport({ ratio: 1 });
    const version = (await row.locator(':scope > .version').boundingBox())!;
    const history = (await row.locator('button.of').boundingBox())!;
    expect(Math.abs(history.y + history.height / 2 - version.y - version.height / 2)).toBeLessThanOrEqual(1);
  }
});

for (const width of [1440, 375]) {
  test(`table mode keeps the search aligned without duplicate details at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    await stubSearch(page, () => MELANOMA);
    await stubHierarchy(page, () => null);
    await openPicker(page);
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.evaluate((element) => Object.assign(element, { selectionMode: 'constraints' }));
    await search(page, 'melanoma');
    const input = picker.locator('.search input');
    const before = await input.boundingBox();
    await picker.locator('.rowhead').first().click();
    const after = await input.boundingBox();
    expect(after!.width).toBeCloseTo(before!.width, 0);
    if (width === 1440) {
      const filter = (await picker.locator('.filter-chip').boundingBox())!;
      expect(filter.x).toBeGreaterThan(after!.x + after!.width);
      expect(filter.y + filter.height / 2).toBeCloseTo(after!.y + after!.height / 2, 0);
    }
    await page.screenshot({ path: testInfo.outputPath('terms-selected.png') });
    for (const name of ['Branches', 'Ontologies', 'Value sets', 'Properties', 'Terms']) {
      await picker.getByRole('tab', { name: new RegExp(`^${name}`, 'i') }).click();
      expect((await input.boundingBox())!.width).toBeCloseTo(before!.width, 0);
    }
    await expect(picker.locator('.rowhead').first()).toContainText('Melanoma');
  });
}

test('expanded constraints request the pin and show only its direct parents', async ({ page }) => {
  const recorded = await stubSearch(page, () => ({
    sources: [source('NCIT', { declaredVersion: '2025' })],
    results: {
      class: results([
        {
          ...classHit('NCIT', 'Melanoma', { under: 'First', descendantCount: 23, definition: 'A definition' }),
          parents: [
            { termIri: 'urn:first', termLabel: 'First' },
            { termIri: 'urn:second', termLabel: 'Second' },
          ],
        },
      ]),
    },
  }));
  await openPicker(page);
  const picker = page.locator('cedar-embeddable-term-picker');
  await picker.evaluate((element) => {
    Object.assign(element, {
      selectionMode: 'constraints',
      constraintSet: {
        constraints: [
          {
            sourceType: 'ontology-term',
            sourceId: 'http://ncit/Melanoma',
            ontologyId: 'NCIT',
            sourceName: 'Melanoma',
            version: { id: 'hash' },
          },
          {
            sourceType: 'ontology-branch',
            branchRootId: 'http://ncit/Melanoma',
            sourceId: 'NCIT',
            branchRootName: 'Melanoma',
            version: { id: 'different' },
          },
        ],
        actions: [],
      },
    });
  });
  await picker.locator('.constraint-toggle').first().click();
  const details = picker.locator('.constraint-details').first();
  await expect(details.locator('bdi')).toHaveText(['First', 'Second']);
  await expect(details).toContainText('A definition');
  await expect(details).toContainText('23');
  expect(recorded.bodies).toContainEqual(
    expect.objectContaining({
      query: 'http://ncit/Melanoma',
      sources: [{ sourceAcronym: 'NCIT', version: { id: 'hash' } }],
    }),
  );
  const response = page.waitForResponse(
    (r) => r.url().endsWith('/search') && r.request().postDataJSON().sources?.[0]?.version?.id === 'different',
  );
  await picker.locator('.constraint-toggle').last().click();
  await (await response).finished();
  await expect(picker.locator('.constraint-details').last()).not.toContainText('A definition');
});

for (const [acronym, note] of [
  ['GAZ', 'Geographic containment is excluded'],
  ['HHEARVS', 'Coverage is partial'],
] as const) {
  test('unversioned choices disclose coverage and omit release controls for ' + acronym, async ({ page }) => {
    const sourceSystem = 'bioportal-current';
    await stubSearch(page, () => ({
      query: 'example',
      sources: [{ sourceSystem, sourceAcronym: acronym, served: 'local', pinnable: false, mode: 'unversioned' }],
      results: {
        class: results([{ ...classHit(acronym, 'Example'), sourceSystem }]),
        branch: results([]),
        ontology: results([]),
        valueSet: results([]),
      },
    }));
    await stubHierarchy(page, () => null);
    const treeRequest = page.waitForRequest((req) => new URL(req.url()).pathname.endsWith('/search/hierarchy'));
    await openPicker(page);
    await search(page, 'example');
    const picker = page.locator('cedar-embeddable-term-picker');
    await picker.locator('.rowhead').first().click();
    await expect(picker.locator('.child .version').first()).toHaveText('Unversioned');
    await expect(picker.locator('button.of')).toHaveCount(0);
    await picker.locator('.child').first().click();
    const detail = picker.locator('.detail');
    const params = new URL((await treeRequest).url()).searchParams;
    expect(params.get('source_system')).toBe(sourceSystem);
    expect(params.has('version_id')).toBe(false);
    await expect(detail).toContainText(note);
    await expect(detail).toContainText('Available terms may change after publication.');
    await expect(detail).not.toContainText('latest');
  });
}
