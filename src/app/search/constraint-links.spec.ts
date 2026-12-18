import { describe, expect, it } from 'vitest';
import type { ConstraintLinks as ModelConstraintLinks } from 'cedar-model-typescript-library';
import type { ConstraintLinks } from './constraint-links';

/** Whether two types are the same type, optional and read-only members included. */
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('the links a constraint can carry', () => {
  it('are declared as the model library declares them', () => {
    // Settled by the compiler: a member either declaration gains or loses fails the typecheck here.
    const same: Same<ConstraintLinks, ModelConstraintLinks> = true;
    expect(same).toBe(true);
  });
});
