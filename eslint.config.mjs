// @ts-check
/**
 * ESLint flat config.
 *
 * `.mjs` rather than `.js` because package.json declares no `type`, so a bare `.js`
 * here would be parsed as CommonJS and these imports would fail.
 *
 * The Angular recommendations are taken whole. CEE switches three of them off —
 * `prefer-inject`, `prefer-standalone`, `prefer-on-push-component-change-detection` —
 * because each names a rewrite of code that predates the idiom. Nothing here predates
 * anything, so the rules stay on and the code is written to them from the start.
 *
 * `ng lint` reads the browser suite and the build scripts as well as `src/`, so their
 * formatting is held to the same rule. Three files there are copies of a source kept
 * elsewhere and are left as that source writes them: `cedarcli check design-tokens
 * --sync-surfaces` generates the two `.generated.mjs` modules, and the Vitest reporter is
 * vendored from `cedar-development/ops/testing/reporters/vitest.mjs`.
 */
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import angular from 'angular-eslint';
import prettierRecommended from 'eslint-plugin-prettier/recommended';

// A leading underscore marks a binding that an interface, override or callback signature
// forces us to declare but that the body does not use.
const unusedVariables = [
  'error',
  {
    argsIgnorePattern: '^_',
    varsIgnorePattern: '^_',
    caughtErrors: 'all',
    caughtErrorsIgnorePattern: '^_',
  },
];

// A promise left unawaited loses its rejection, and one passed where a callback's result is ignored
// runs out of order with what follows it. Both need the types, so they are named here rather than
// taken with the whole type-checked preset, whose other rules this code has not been written to.
const promiseRules = {
  '@typescript-eslint/no-floating-promises': 'error',
  '@typescript-eslint/no-misused-promises': 'error',
  '@typescript-eslint/await-thenable': 'error',
};

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      'dist-bundle/**',
      'dist-npm/**',
      'dist-types/**',
      'out-tsc/**',
      '**/node_modules/**',
      '.angular/**',
      'browser/test-results/**',
      'browser/test-reports/**',
      'browser/tests/*.generated.mjs',
      'scripts/test-monitor-vitest.mjs',
    ],
  },
  {
    // The generated link types switch Prettier's rule off themselves, and .prettierignore leaves
    // them out as well, so ESLint would report that directive as unused in a file nobody edits.
    files: ['src/app/search/generated/**'],
    linterOptions: { reportUnusedDisableDirectives: 'off' },
  },
  {
    files: ['src/**/*.ts'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      ...angular.configs.tsRecommended,
      prettierRecommended,
    ],
    processor: angular.processInlineTemplates,
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'prettier/prettier': 'error',
      '@typescript-eslint/no-unused-vars': unusedVariables,
      ...promiseRules,
      // Custom elements carry `cedar-*` tags by host contract; internal components carry
      // `cevcd-*` or `cetp-*` prefixes.
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: ['cevcd', 'cetp', 'cedar'], style: 'kebab-case' },
      ],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: ['cevcd', 'cetp'], style: 'camelCase' },
      ],
    },
  },
  {
    // The browser suite is its own package with a program of its own, which the promise rules read.
    files: ['browser/**/*.ts'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, prettierRecommended],
    languageOptions: {
      globals: { ...globals.node, ...globals.browser },
      parserOptions: {
        project: ['./browser/tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'prettier/prettier': 'error',
      '@typescript-eslint/no-unused-vars': unusedVariables,
      ...promiseRules,
    },
  },
  {
    files: ['**/*.html'],
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
  },
  {
    files: ['**/*.mjs', '**/*.js'],
    extends: [js.configs.recommended, prettierRecommended],
    languageOptions: { globals: { ...globals.node } },
  },
);
