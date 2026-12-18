/**
 * The terminology server's base, as a host names it, in the one form the client hangs its paths off.
 *
 * Unset or blank, the picker fails closed without sending requests to the host page's origin, and the
 * answer is `null`. A host may name an absolute `http:` or `https:` URL, or a path from the root or
 * from the page (`/` for same-origin proxy, `/…`, `./…`, `../…`), which are the forms CED accepts.
 * The answer ends in exactly one slash.
 *
 * Anything else is `undefined`, which the picker reports as a configuration error rather than
 * sending a request it cannot address. That covers a value that is not a string, another scheme
 * such as `javascript:` or `file:`, a protocol-relative `//host`, a URL that carries credentials,
 * which `fetch` refuses, and a query or fragment, which the paths the client appends would land
 * inside.
 */
export function serverBase(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (/[?#\\]/.test(trimmed)) return undefined;
  const slashed = `${trimmed.replace(/\/+$/, '')}/`;
  if (/^(\/(?!\/)|\.\.?\/)/.test(trimmed)) {
    return /\s/.test(trimmed) || [...trimmed].some((ch) => ch.charCodeAt(0) < 0x20) ? undefined : slashed;
  }
  if (!/^https?:\/\//i.test(trimmed) || /^https?:\/\/[^/]*@/i.test(trimmed)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
  if (parsed.username !== '' || parsed.password !== '') return undefined;
  return `${parsed.href.replace(/\/+$/, '')}/`;
}
