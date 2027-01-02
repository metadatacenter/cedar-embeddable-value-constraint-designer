import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it } from 'vitest';
import { provideLocalization } from '../../i18n/localization';
import { ExpansionPreviewComponent, listedMember } from './expansion-preview.component';
import type { ExpandedTermMember } from '../../cevcd-public-api';

afterEach(() => TestBed.resetTestingModule());

it('names where an answer the draft itself defines comes from, and the vocabulary of any other term', () => {
  TestBed.configureTestingModule({ providers: [provideLocalization()] });
  const fixture = TestBed.createComponent(ExpansionPreviewComponent);
  const preview = fixture.componentInstance;
  const answer: ExpandedTermMember = {
    iri: 'https://repo.metadatacenter.org/cadsr/value-domains/2015151/codes/Alive',
    display: 'ALIVE',
    inactive: false,
    sourceAcronym: 'LOCAL',
  };
  const term = { type: 'class', termIri: answer.iri, sourceAcronym: answer.sourceAcronym, termType: 'value' };
  const values = [term, { ...term, termIri: 'https://example.org/values/other' }];
  fixture.componentRef.setInput('state', { ready: () => ({ query: { valueConstraints: { values } } }) });
  expect(listedMember([term, { ...term, termType: 'class' }], answer)).toBe(false);
  expect(preview.sourceOf(answer)).toBe('caDSR');
  expect(preview.sourceOf({ ...answer, iri: 'https://example.org/values/other' })).toBe('Defined in this list');
  expect(preview.sourceOf({ ...answer, version: 'hash' })).toBe('LOCAL');
  expect(preview.sourceOf({ ...answer, sourceAcronym: 'DOID' })).toBe('DOID');
  expect(preview.sourceOf({ ...answer, sourceAcronym: null, system: 'http://example.org/system' })).toBe(
    'http://example.org/system',
  );
});
