/** Pure boundary predicate. A real check-and-reserve transaction needs a separate atomicity guarantee. */
export function overlaps(s1: number, e1: number, s2: number, e2: number): boolean {
  if (![s1,e1,s2,e2].every(Number.isSafeInteger) || s1 >= e1 || s2 >= e2) throw new RangeError('positive intervals with safe integer endpoints are required');
  return s1 < e2 && s2 < e1;
}
