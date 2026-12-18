import { DisplayText } from 'cedar-model-typescript-library/policy';
import { elideText, hasFewerGraphemes, searchKey, splitMatch } from './text-match';

describe('text-match ASCII fast paths', () => {
  const asciiSamples = [
    '',
    ' ',
    'Melanoma',
    'DOID_1909',
    'Have you been diagnosed with melanoma in the past - skin cancer:Find:Pt:^Patient:Ord:PhenX',
  ];
  const unicodeSamples = ['mélanome malin', 'e\u0301clair', '👩‍🔬 researcher', 'שָׁלוֹם', 'a\u200db'];

  it('matches DisplayText.searchKey on both ASCII and Unicode inputs', () => {
    for (const sample of [...asciiSamples, ...unicodeSamples]) {
      expect(searchKey(sample)).toBe(DisplayText.searchKey(sample));
    }
  });

  it('matches DisplayText.splitMatch across queries, including pre-folded ASCII queries', () => {
    const queries = ['', ' ', 'mel', 'MEL', 'Skin', 'malin', 'éclair', 'missing'];
    for (const sample of [...asciiSamples, ...unicodeSamples]) {
      for (const query of queries) {
        expect(splitMatch(sample, query)).toEqual(DisplayText.splitMatch(sample, query));
        expect(splitMatch(sample, query, searchKey(query))).toEqual(DisplayText.splitMatch(sample, query));
      }
    }
  });

  it('matches DisplayText.elide across limits and Unicode inputs', () => {
    for (const sample of [...asciiSamples, ...unicodeSamples]) {
      for (const [max, tail] of [
        [96, 28],
        [44, 12],
        [10, 3],
        [6, 0],
        [0, 5],
      ] as const) {
        expect(elideText(sample, max, tail)).toBe(DisplayText.elide(sample, max, tail));
      }
    }
  });

  it('counts graphemes identically for ASCII and combining/astral sequences', () => {
    for (const sample of ['', 'a', 'ab', 'abc', 'e\u0301', 'e\u0301a', '👩‍🔬', '👩‍🔬a']) {
      for (const min of [1, 2, 3, 4]) {
        expect(hasFewerGraphemes(sample, min)).toBe(DisplayText.take(sample, min - 1) === sample);
      }
    }
  });
});
