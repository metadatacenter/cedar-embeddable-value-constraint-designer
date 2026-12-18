import { DisplayText } from 'cedar-model-typescript-library/policy';

/** Printable ASCII strings need no Unicode grapheme segmentation, NFC normalization, or locale-aware folding. */
const PRINTABLE_ASCII = /^[\u0020-\u007e]*$/;

/** Normalizes a label or query for case-insensitive matching, matching `DisplayText.searchKey`. */
export function searchKey(value: string): string {
  return PRINTABLE_ASCII.test(value) ? value.toLowerCase() : DisplayText.searchKey(value);
}

/**
 * Splits `text` around the first case-insensitive match of `query` (or a pre-folded ASCII `foldedQuery`),
 * matching `DisplayText.splitMatch`.
 */
export function splitMatch(text: string, query: string, foldedQuery?: string): readonly [string, string, string] {
  if (PRINTABLE_ASCII.test(text) && PRINTABLE_ASCII.test(query)) {
    const wanted = foldedQuery ?? query.toLowerCase();
    if (!wanted) return [text, '', ''];
    const index = text.toLowerCase().indexOf(wanted);
    return index < 0
      ? [text, '', '']
      : [text.slice(0, index), text.slice(index, index + wanted.length), text.slice(index + wanted.length)];
  }
  return DisplayText.splitMatch(text, query);
}

/** Shortens `value` from the middle while preserving both ends, matching `DisplayText.elide`. */
export function elideText(value: string, max = 96, tail = 28): string {
  if (PRINTABLE_ASCII.test(value) && Number.isFinite(max) && Number.isFinite(tail)) {
    const limit = Math.max(1, Math.trunc(max));
    if (value.length <= limit) return value;
    const keep = Math.max(0, Math.min(Math.trunc(tail), limit - 1));
    const head = value.slice(0, limit - keep - 1).trimEnd();
    const end = keep ? value.slice(value.length - keep).trimStart() : '';
    return `${head}…${end}`;
  }
  return DisplayText.elide(value, max, tail);
}

/** Whether `value` has strictly fewer displayed graphemes than `minimum`. */
export function hasFewerGraphemes(value: string, minimum: number): boolean {
  if (PRINTABLE_ASCII.test(value) && Number.isFinite(minimum)) {
    return minimum < 1 ? value.length === 0 : value.length < Math.trunc(minimum);
  }
  return DisplayText.take(value, minimum - 1) === value;
}
