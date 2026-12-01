# Rental example

The source currently calculates `days × dailyRateMinor` with exact `bigint`
currency arithmetic. Canonical records describe that base formula and a separate
proposal: apply a 10% discount after seven whole days. The proposal remains
advisory. Its exact result can contain fractional minor units; rounding, taxes,
stacked discounts, refunds and commissions remain open questions. No source
implementation of the discount or proof of implementation conformance is
claimed.

The project also references the offline interval knowledge used by the hospital
example. Kernel checks can demonstrate the interval equivalence and evaluate
the pricing expression. Such checks do not prove an atomic booking transaction.

Initialize or restore missing fixture records additively with
`node --import tsx scripts/create-example.ts` from the repository root. Existing
source, record revisions and actual verification history are preserved.

CLT-authored example code and definitions are licensed under Apache-2.0. The
bundled knowledge license migration records new revisions and preserves old
pins; historical metadata remains inspectable rather than being rewritten.
