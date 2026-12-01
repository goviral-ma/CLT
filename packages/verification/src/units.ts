export type Dimensions = Map<string, number>;

/** Units are symbolic and exact. No aliases, implicit conversions or currency conversions. */
export function parseUnit(unit?: string): Dimensions {
  const dimensions: Dimensions = new Map();
  if (unit === undefined || unit === '' || unit === '1') return dimensions;
  if (typeof unit !== 'string' || unit.length > 200) throw new Error('Invalid or oversized unit');
  const parts = unit.split(/([*/])/);
  let direction = 1;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    if (i % 2 === 1) { direction = part === '/' ? -1 : 1; continue; }
    const match = /^([A-Za-z][A-Za-z0-9_]*)(?:\^(-?\d+))?$/.exec(part);
    if (!match) throw new Error(`Unsupported unit syntax: ${unit}`);
    const exponent = direction * Number(match[2] ?? 1);
    if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 16) throw new Error('Unit exponent exceeds budget');
    dimensions.set(match[1]!, (dimensions.get(match[1]!) ?? 0) + exponent);
  }
  return clean(dimensions);
}

function clean(dimensions: Dimensions): Dimensions {
  return new Map([...dimensions].filter(([, exponent]) => exponent !== 0).sort(([a], [b]) => a.localeCompare(b, 'en')));
}
export function combineUnits(a: Dimensions, b: Dimensions, divide = false): Dimensions {
  const result = new Map(a);
  for (const [key, exponent] of b) result.set(key, (result.get(key) ?? 0) + (divide ? -exponent : exponent));
  return clean(result);
}
export function formatUnit(dimensions: Dimensions): string | undefined {
  const parts = [...clean(dimensions)].map(([key, exponent]) => exponent === 1 ? key : `${key}^${exponent}`);
  return parts.length ? parts.join('*') : undefined;
}
export function sameUnits(a?: string, b?: string): boolean {
  return formatUnit(parseUnit(a)) === formatUnit(parseUnit(b));
}
