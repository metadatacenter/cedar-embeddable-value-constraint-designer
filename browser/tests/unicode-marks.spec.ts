import { expect, test } from '@playwright/test';
import { classHit, ontologyHit, results, search, source, stubSearch } from './support';

/**
 * The model library's Unicode contract as the picker applies it. `unicode-policy.spec.ts` holds the
 * library to it before anything is built; this holds the built picker to it.
 *
 * A locale that folds case its own way, as Turkish folds the dotted capital I, or a name whose accent
 * is stored as a separate mark, must not move a row's mark off the characters the query matched.
 */
for (const locale of ['en-US', 'tr-TR']) {
  test(`the picker marks the part of a name a query matched in ${locale}`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale, ...(baseURL ? { baseURL } : {}) });
    try {
      const page = await context.newPage();
      await stubSearch(page, () => ({
        sources: [source('IXO', { name: 'İxodes Anatomy' }), source('ENC', { name: 'Encyclopédie Ontology' })],
        results: {
          class: results([classHit('IXO', 'xodes scutum')]),
          ontology: results([ontologyHit('IXO', 4, true), ontologyHit('ENC', 2, true)]),
        },
      }));
      await page.goto('/?mode=constraints');
      const picker = page.locator('cedar-embeddable-term-picker');
      await picker.locator('.picker').waitFor();
      /** Shows the ontology rows that answer `query`. */
      const show = async (query: string) => {
        await search(page, query);
        const tab = picker.getByRole('tab', { name: /^Ontologies/ });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-selected', 'true');
      };
      /** Each ontology row's name, with the part of it the row marks. */
      const marked = () =>
        picker
          .locator('.result-name .title')
          .evaluateAll((titles) =>
            titles.map((title) => [title.textContent, title.querySelector('mark')?.textContent ?? null]),
          );
      await show('xodes');
      await expect.poll(marked).toEqual([
        ['İxodes Anatomy', 'xodes'],
        ['Encyclope\u0301die Ontology', null],
      ]);
      await show('PÉDIE');
      await expect.poll(marked).toEqual([
        ['İxodes Anatomy', null],
        ['Encyclope\u0301die Ontology', 'pe\u0301die'],
      ]);
    } finally {
      await context.close();
    }
  });
}
