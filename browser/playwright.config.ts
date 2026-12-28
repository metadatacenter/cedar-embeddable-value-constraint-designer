import { defineConfig } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// macOS 27 refuses Firefox its Application Support folder unless the app that started the run
// has been granted access, and Firefox then exits with "Could not find profile folder". On macOS
// it gets a home folder of its own; the profile Playwright gives it is unchanged. Firefox marks
// the Downloads and Library folders it creates there undeletable, so the home is a fixed folder
// beside Playwright's browser cache, never one a build's temporary directory would remove.
const firefoxHome = join(homedir(), 'Library', 'Caches', 'playwright-firefox-home');
if (process.platform === 'darwin') mkdirSync(firefoxHome, { recursive: true });
const firefoxLaunch =
  process.platform === 'darwin'
    ? { env: { ...process.env, CFFIXED_USER_HOME: firefoxHome } as Record<string, string> }
    : {};

/**
 * Behaviour, not screenshots.
 *
 * Every failure this suite exists for was found by hand in a browser and by nothing else: a fold
 * that swallowed a group, a panel that cleared the list an author was choosing from, rows reading
 * "BERO BERO", a row three times the height of its neighbours. None of them are visible to a unit
 * test, and none of them need a screenshot to assert — they need a real browser, real layout, and
 * the built bundle.
 *
 * The terminology server is not one of the things under test. Every response is a fixture, so the
 * suite is hermetic and says what the component does with an answer rather than whether the server
 * gave a good one.
 */
const port = Number(process.env.PORT ?? 4599);

export default defineConfig({
  testDir: './tests',
  testIgnore: 'unicode-policy.spec.ts',
  fullyParallel: true,
  workers: process.env.CEDAR_TEST_WORKERS ? Number(process.env.CEDAR_TEST_WORKERS) : undefined,
  forbidOnly: !!process.env.CI,
  // A retry must not hide an unreliable case.
  retries: 0,
  // Every case runs, in CI too, so one run shows everything that is broken.
  maxFailures: 0,
  reporter: [
    [process.env.CI ? 'line' : 'list'],
    ['json', { outputFile: `test-reports/cedar-playwright-${process.pid}.json` }],
  ],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: process.env.CEDAR_TEST_TRACE === 'on' ? 'retain-on-failure' : 'off',
    screenshot: process.env.CI ? 'only-on-failure' : 'off',
  },
  // New functional/accessibility specs automatically run in every engine.
  projects: (['chromium', 'firefox', 'webkit'] as const).map((browserName) => ({
    name: browserName,
    use: {
      browserName,
      viewport: { width: 1280, height: 720 },
      ...(browserName === 'firefox' ? { launchOptions: firefoxLaunch } : {}),
    },
  })),
  webServer: {
    command: 'node serve.mjs',
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
