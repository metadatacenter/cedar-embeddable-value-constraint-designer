import { expect, it } from 'vitest';
import { serverBase } from './server-base';

it('reads an unset or blank base as the page origin', () => {
  for (const value of [null, undefined, '', '   ']) expect(serverBase(value)).toBeNull();
});

it('ends an absolute or relative base in exactly one slash', () => {
  expect(serverBase('https://terms.example/api')).toBe('https://terms.example/api/');
  expect(serverBase('https://terms.example/api/')).toBe('https://terms.example/api/');
  expect(serverBase(' https://terms.example/// ')).toBe('https://terms.example/');
  expect(serverBase('http://localhost:9004')).toBe('http://localhost:9004/');
  expect(serverBase('/terminology')).toBe('/terminology/');
  expect(serverBase('/')).toBe('/');
  expect(serverBase('./api/')).toBe('./api/');
  expect(serverBase('../api')).toBe('../api/');
});

it('refuses a base no request could be addressed to', () => {
  for (const value of [
    42,
    {},
    'javascript:alert(1)',
    'data:application/json,{}',
    'file:///etc/',
    'ftp://terms.example/',
    '//terms.example/api',
    'https://user:secret@terms.example/',
    'https://terms.example/api?key=1',
    'https://terms.example/api#top',
    'terms.example/api',
    '/\\evil.com',
    '/api foo',
    'http:evil.com',
    'https://@terms.example/',
  ]) {
    expect(serverBase(value), String(value)).toBeUndefined();
  }
});
