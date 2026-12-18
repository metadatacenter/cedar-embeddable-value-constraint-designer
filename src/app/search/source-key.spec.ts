import { describe, expect, it } from 'vitest';
import { DEFAULT_SOURCE_SYSTEM, sameSystem, selectorOf, sourceKey, systemOf } from './source-key';

describe('source keys', () => {
  it('reads an absent or blank system as BioPortal, and any system without regard to case', () => {
    expect(systemOf(undefined)).toBe(DEFAULT_SOURCE_SYSTEM);
    expect(systemOf(null)).toBe(DEFAULT_SOURCE_SYSTEM);
    expect(systemOf('  ')).toBe(DEFAULT_SOURCE_SYSTEM);
    expect(systemOf(' AgroPortal ')).toBe('agroportal');
    expect(sameSystem('BioPortal', undefined)).toBe(true);
    expect(sameSystem('BioPortal', 'agroportal')).toBe(false);
  });

  it('keys a source by its system and its acronym together', () => {
    expect(sourceKey({ sourceAcronym: 'DOID' })).toBe(sourceKey({ sourceSystem: 'BioPortal', sourceAcronym: 'DOID' }));
    expect(sourceKey({ sourceAcronym: 'DOID' })).not.toBe(
      sourceKey({ sourceSystem: 'agroportal', sourceAcronym: 'DOID' }),
    );
    // The acronym is the system's own identifier, so its case is kept.
    expect(sourceKey({ sourceAcronym: 'DOID' })).not.toBe(sourceKey({ sourceAcronym: 'doid' }));
  });

  it('names the system on a request only where it is not BioPortal', () => {
    expect(selectorOf({ sourceSystem: 'BioPortal', sourceAcronym: 'DOID' })).toEqual({ sourceAcronym: 'DOID' });
    expect(selectorOf({ sourceSystem: 'AgroPortal', sourceAcronym: 'DOID' })).toEqual({
      sourceSystem: 'agroportal',
      sourceAcronym: 'DOID',
    });
  });
});
