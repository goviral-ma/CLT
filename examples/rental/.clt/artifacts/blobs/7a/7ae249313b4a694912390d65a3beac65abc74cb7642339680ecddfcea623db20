/** Current implementation: exact base price in minor currency units, without discounts. */
export function priceMinor(days: number, dailyRateMinor: bigint): bigint {
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError('days must be a positive safe integer');
  if (dailyRateMinor < 0n) throw new RangeError('daily rate must be nonnegative');
  return BigInt(days) * dailyRateMinor;
}
