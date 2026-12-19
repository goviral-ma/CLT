# Computational Laws Lab

Run `pnpm lab` from the repository root. For solver queries, assumptions, witnesses and finite search results, run `pnpm --silent lab --json`. The command reads the [versioned catalog](../../knowledge-library/lab-0.1.0.clt.json) and runs [the experiments](experiments.ts). No server or agent is required.

## What the results mean

| Question | Method | Expected result |
| --- | --- | --- |
| Does an insulated three-cell update conserve the sum at r = 3/5? | Linear rational proof | Yes for equal heat capacities |
| Does it preserve 0–100 °C? | Two solver checks | Yes at 3/10. Counterexample at 3/5 |
| Can separate withdrawals overdraw a shared pool? | Integer counterexample | Yes, even at stock 1 |
| Does the joint budget preserve nonnegative stock? | Integer proof | Yes within one snapshot |
| Can an approved but revoked request pass the stated guard? | Boolean proof | No |
| What is 5 J/s over 9 s? | Exact evaluation with units | 45 J |
| Can feasible departures make the queue negative? | Integer proof | No under the given update order |
| What is the probability of two independent failures at 1/10 and 1/5? | Exact evaluation | 1/50. Independence is an assumption |
| Which production mix maximizes 3x + 5y with 2x + 3y ≤ 12? | Exhaustive integer search on [0,6]² | 19 feasible pairs among 49. Maximum 20 at (0,4) |
| How can a message reach D from A? | Directed breadth-first search | A → B → D. A → C → D is equally short |
| Can two participants hold a token simultaneously? | Reachability in the supplied state graph | Only idle, first and second are reachable. Missing transitions would invalidate the interpretation |

The last three experiments call library functions directly. The lab also replays both heat trajectories with exact synchronous updates and reports the first out-of-bounds state. The nine knowledge entries become nine proposed laws in Explorer. The two deliberately false claims are controls. An all-laws check should expose them.

## Follow one change

1. Run `pnpm example` and follow the [Explorer setup](../../README.md#run-from-source). Repeat setup preserves local records. New checkouts generate their own project identity and evidence under the ignored `.clt/` directory.
2. Inspect `PRB-composition`, `DEC-budget` and `BND-budget`. Compare `LAW-joint` and `LAW-separate`. The joint rule admits **a + b ≤ stock**. The alternative admits **a ≤ stock and b ≤ stock**.
3. Run `pnpm clt verify LAW-joint --path examples/lab` and `pnpm clt verify LAW-separate --path examples/lab`. Inspect the assumptions and witness in Explorer. Evidence from these commands belongs to the local project. The standalone report always uses the bundled catalog.
4. Read [the implementation](src/stock.ts). The [regression test](../../tests/lab.test.ts) checks the actual admission function at 1,331 points. It compares against the guard inside the implication. Testing the implication alone would miss incorrect refusals.
5. As a local exercise in a disposable checkout, replace the sum check with two independent checks. Rerun `pnpm test tests/lab.test.ts` and inspect the binding in Explorer. The source test should fail while the original theorem remains true. Restore the sum check after the exercise.

The [research notes](../../docs/RESEARCH.md) derive the change criterion and list remaining obligations. The [legacy scheduling fixtures](../hospital) retain exact interval reuse across two projects. Run `pnpm example:legacy` to prepare them.
