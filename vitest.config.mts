import { defineConfig } from 'vitest/config';

// Direct Vitest runs (including Stryker) use the portable designer tests.
// Angular CLI runs the full suite, including components compiled with templates and TestBed.
export default defineConfig({
  test: {
    globals: true,
    include: ['src/app/designer/{model,expansion}/**/*.spec.ts', 'src/app/designer/reference-identity.spec.ts'],
  },
});
