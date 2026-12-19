/** Pure snapshot check. The caller owns synchronization. */
export function accepts(stock: bigint, a: bigint, b: bigint): boolean {
  return stock >= 0n && a >= 0n && b >= 0n && a + b <= stock;
}
