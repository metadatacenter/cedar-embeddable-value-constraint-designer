import { describe, expect, it } from 'vitest';
import { plainCopy } from './plain-copy';
import { at } from '../../testing/at';

/** A Proxy as a framework's reactivity makes one: it reads through to the object it wraps. */
const reactive = <T extends object>(target: T): T =>
  new Proxy(target, {
    get: (object, key, receiver) => {
      const value: unknown = Reflect.get(object, key, receiver);
      return value !== null && typeof value === 'object' ? reactive(value) : value;
    },
  });

describe('a copy of data a host passed', () => {
  const set = () => ({
    constraints: [{ sourceType: 'ontology', ontologyId: 'DOID', version: { id: 'hash-2025' } }],
    actions: [{ action: 'delete', termUri: 'http://purl.obolibrary.org/obo/DOID_4' }],
  });

  it('is made through a Proxy, which structuredClone refuses', () => {
    const wrapped = reactive(set());
    expect(() => structuredClone(wrapped)).toThrow();
    const copied = plainCopy(wrapped);
    expect(copied).toEqual(set());
    expect(structuredClone(copied)).toEqual(set());
  });

  it('shares nothing with what it was made from', () => {
    const original = set();
    const copied = plainCopy(original);
    at(original.constraints, 0).version.id = 'hash-2026';
    original.actions.push({ action: 'delete', termUri: 'urn:other' });
    expect(copied).toEqual(set());
  });

  it('keeps a shared object shared and a circular one circular', () => {
    const version = { id: 'hash-2025' };
    const original: Record<string, unknown> = { a: version, b: version };
    original['self'] = original;
    const copied = plainCopy(original);
    expect(copied['a']).toBe(copied['b']);
    expect(copied['a']).not.toBe(version);
    expect(copied['self']).toBe(copied);
  });

  it('keeps what is not an array or an object of data as it is', () => {
    const when = new Date(0);
    expect(plainCopy({ when, count: 3, name: null }).when).toBe(when);
  });
});
