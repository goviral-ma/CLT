/** Exact arithmetic. Decimal inputs must be strings: JS floats are never money. */
export class Rational {
  readonly numerator: bigint;
  readonly denominator: bigint;

  constructor(numerator: bigint, denominator = 1n) {
    if (denominator === 0n) throw new Error('Division by zero');
    if (numerator.toString(2).length > 8192 || denominator.toString(2).length > 8192) {
      throw new Error('Arithmetic result exceeds the 8192-bit budget');
    }
    const sign = denominator < 0n ? -1n : 1n;
    const gcd = (a: bigint, b: bigint): bigint => {
      a = a < 0n ? -a : a;
      b = b < 0n ? -b : b;
      while (b !== 0n) [a, b] = [b, a % b];
      return a || 1n;
    };
    const divisor = gcd(numerator, denominator);
    this.numerator = numerator / divisor * sign;
    this.denominator = denominator / divisor * sign;
  }

  static parse(input: unknown): Rational {
    if (typeof input === 'number') {
      if (!Number.isSafeInteger(input)) throw new Error('Numeric literals must be safe integers; use an exact string for fractions or decimals');
      return new Rational(BigInt(input));
    }
    if (typeof input !== 'string' || input.length > 512) throw new Error('Expected a bounded exact numeric string or safe integer');
    if (/^[+-]?\d+$/.test(input)) return new Rational(BigInt(input));
    const fraction = /^([+-]?\d+)\/(\d+)$/.exec(input);
    if (fraction) return new Rational(BigInt(fraction[1]!), BigInt(fraction[2]!));
    const decimal = /^([+-]?)(\d+)\.(\d+)$/.exec(input);
    if (decimal) {
      const sign = decimal[1] === '-' ? -1n : 1n;
      return new Rational(sign * BigInt(decimal[2]! + decimal[3]!), 10n ** BigInt(decimal[3]!.length));
    }
    throw new Error('Invalid exact number; exponent notation and implicit floating point are unsupported');
  }

  add(other: Rational): Rational { return new Rational(this.numerator * other.denominator + other.numerator * this.denominator, this.denominator * other.denominator); }
  sub(other: Rational): Rational { return new Rational(this.numerator * other.denominator - other.numerator * this.denominator, this.denominator * other.denominator); }
  mul(other: Rational): Rational { return new Rational(this.numerator * other.numerator, this.denominator * other.denominator); }
  div(other: Rational): Rational { return new Rational(this.numerator * other.denominator, this.denominator * other.numerator); }
  compare(other: Rational): number {
    const delta = this.numerator * other.denominator - other.numerator * this.denominator;
    return delta < 0n ? -1 : delta > 0n ? 1 : 0;
  }
  toString(): string { return this.denominator === 1n ? this.numerator.toString() : `${this.numerator}/${this.denominator}`; }
}
