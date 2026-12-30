import { test, expect, type Page } from '@playwright/test';
import { classHit, openPicker, pageOf, results, source, type SearchBody } from './support';

/**
 * How many searches the built picker sends for real keys and real layout.
 *
 * `src/app/request-counts.spec.ts` counts the wider set of actions. These are the counts that need a
 * browser. The page's clock is paused, so a slow machine cannot turn quick typing into a pause.
 */
const PREFIXES = ['m', 'me', 'mel', 'mela', 'melan', 'melano', 'melanom', 'melanoma'];
const UNFINISHED = PREFIXES.slice(0, -1);
const TERMS = Array.from({ length: 30 }, (_, i) => classHit('NCIT', `Term ${String(i).padStart(2, '0')}`));

interface RequestLog {
  readonly sent: { readonly query: string; readonly offset: number }[];
  readonly cancelled: string[];
}

/**
 * Logs each search where the picker calls `fetch`. A request cancelled at once may never reach a
 * Playwright route, so counting at the route could miss it.
 */
async function logRequests(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    const requestLog: RequestLog = { sent: [], cancelled: [] };
    Object.assign(window, { requestLog });
    window.fetch = async (input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string; offset?: number };
      requestLog.sent.push({ query: body.query, offset: body.offset ?? 0 });
      try {
        return await send(input, init);
      } catch (error) {
        if (init?.signal?.aborted) requestLog.cancelled.push(body.query);
        throw error;
      }
    };
  });
}

/** The requests logged since the last call. */
function take(page: Page): Promise<RequestLog> {
  return page.evaluate(() => {
    const { requestLog } = window as unknown as { requestLog: RequestLog };
    return { sent: requestLog.sent.splice(0), cancelled: requestLog.cancelled.splice(0) };
  });
}

/** How many requests the log holds, leaving them there. */
function sentCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { requestLog: RequestLog }).requestLog.sent.length);
}

/** Runs the page's clock until no search is under way and no timer is left to start one. */
async function settle(page: Page): Promise<void> {
  await expect(async () => {
    await page.clock.runFor(1_000);
    await expect(page.locator('cedar-embeddable-term-picker .working')).toHaveClass(/\bidle\b/, { timeout: 100 });
  }).toPass();
}

/** Opens the picker, lets the development host's own first search finish, and pauses the clock. */
async function openPaused(page: Page): Promise<void> {
  await logRequests(page);
  await page.route('**/search', async (route) => {
    const body = route.request().postDataJSON() as SearchBody;
    // Left unanswered, so the next key finds the request still under way.
    if (UNFINISHED.includes(body.query)) return;
    const offset = body.offset ?? 0;
    const blocks = (body.types ?? []).map((kind) => [
      kind,
      kind === 'class'
        ? results(TERMS.slice(offset, offset + 25), { totalCount: TERMS.length, page: pageOf(body) })
        : results([]),
    ]);
    await route.fulfill({
      json: { query: body.query, sources: [source('NCIT')], results: Object.fromEntries(blocks) },
    });
  });
  await page.clock.install({ time: 0 });
  await openPicker(page);
  await page.locator('cedar-embeddable-term-picker .tabs .badge').first().waitFor();
  await page.clock.pauseAt(3_600_000);
  await settle(page);
  await take(page);
}

test('quick typing sends one search, and a pause after each key sends one the next key cancels', async ({ page }) => {
  await openPaused(page);
  const input = page.locator('cedar-embeddable-term-picker .search input[type=search]');
  const type = async (pace: number) => {
    await input.fill('');
    await settle(page);
    for (const text of PREFIXES) {
      await input.press(text.slice(-1));
      await page.clock.runFor(pace);
    }
    await settle(page);
    const log = await take(page);
    return { sent: log.sent.map((request) => request.query), cancelled: log.cancelled };
  };

  expect(await type(100)).toEqual({ sent: ['melanoma'], cancelled: [] });
  // The first two prefixes are below the length searched across every ontology.
  expect(await type(300)).toEqual({ sent: PREFIXES.slice(2), cancelled: UNFINISHED.slice(2) });
});

for (const { height, offsets } of [
  { height: 720, offsets: [0] },
  { height: 2400, offsets: [0, 25] },
]) {
  test(`an answer in a window ${height}px tall sends ${offsets.length} before any scroll`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height });
    await openPaused(page);
    const sentOffsets = async () => (await take(page)).sent.map((request) => request.offset);
    await page.locator('cedar-embeddable-term-picker .search input[type=search]').fill('carcinoma');
    await settle(page);
    expect(await sentOffsets()).toEqual(offsets);

    // The first answer covers every tab, and a list already read to its end asks for nothing more.
    const picker = page.locator('cedar-embeddable-term-picker');
    await expect(picker.getByRole('tab')).toHaveCount(3);
    for (const name of ['Branches', 'Ontologies', 'Terms']) {
      const tab = picker.getByRole('tab', { name: new RegExp(`^${name}`) });
      await tab.press('Enter');
      await settle(page);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    }
    expect(await sentOffsets()).toEqual([]);

    if (offsets.length === 1) {
      const list = page.locator('cedar-embeddable-term-picker .results');
      await list.evaluate((element) => element.scrollTo(0, element.scrollHeight));
      // The browser reports the scroll on its own time, and nothing redraws while the clock is paused.
      await expect.poll(() => sentCount(page)).toBe(1);
      await settle(page);
      expect(await sentOffsets()).toEqual([25]);
    }
  });
}
