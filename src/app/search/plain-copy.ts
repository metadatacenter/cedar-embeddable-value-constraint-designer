/** Whether a value is an object of data rather than an array or a built-in such as a date. */
function isRecord(value: object): value is Record<string, unknown> {
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) return true;
  return Object.prototype.toString.call(value) === '[object Object]';
}

/**
 * A copy of data a host passed, made by reading it rather than by cloning it.
 *
 * `structuredClone` refuses a Proxy, and a Vue `reactive()` object or a Svelte `$state` value is
 * one, so a picker handed a constraint set from either threw `DataCloneError` before it drew
 * anything. Reading goes through a Proxy as through the object it wraps. Arrays and objects are
 * copied member by member, own enumerable keys only, as JSON reads them, and anything else is kept
 * as it is. An object reached twice is copied once, so shared and circular references stay so.
 */
export function plainCopy<T>(value: T): T {
  const copies = new Map<object, unknown>();
  const copy = (item: unknown): unknown => {
    if (item === null || typeof item !== 'object') return item;
    const hit = copies.get(item);
    if (hit !== undefined) return hit;
    if (Array.isArray(item)) {
      const members = new Array<unknown>(item.length);
      copies.set(item, members);
      for (let i = 0; i < item.length; i++) members[i] = copy(item[i]);
      return members;
    }
    if (!isRecord(item)) return item;
    const fields: Record<string, unknown> = {};
    copies.set(item, fields);
    for (const key in item) {
      if (Object.hasOwn(item, key)) {
        Object.defineProperty(fields, key, {
          value: copy(item[key]),
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    }
    return fields;
  };
  // The copy has the shape of what it was made from, which the compiler cannot follow through the
  // walk above.
  return copy(value) as T;
}
