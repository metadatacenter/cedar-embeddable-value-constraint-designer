/**
 * The element of a list a test relies on, where a negative index counts back from the end. A missing
 * element fails the test here, with the index and the list's length, rather than as a read of
 * undefined further on.
 */
export function at<T>(list: ArrayLike<T>, index: number): T {
  const element = list[index < 0 ? list.length + index : index];
  if (element === undefined) throw new Error(`Expected an element at index ${index} of a list of ${list.length}.`);
  return element;
}
