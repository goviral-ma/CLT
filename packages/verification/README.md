# Mathematical kernel v0.1

The evaluator uses exact `BigInt` fractions. Supply decimals and rational values as
strings (`"0.1"`, `"9/10"`); a JavaScript numeric input must be a safe integer.
`Int / Int` produces an exact Rational. Units are symbolic, checked before
execution and never converted implicitly. `MAD/day × day` produces `MAD`.

`validate(expression, variables)` reports inferred types, dimensions and
division-by-zero obligations. `evaluate(expression, inputs, variables)` computes
only the supplied model. It does not execute project source code or bind a
mathematical theorem to an implementation.

`prove(assumptions, claim, variables, {timeout_ms})` and
`checkSat(constraints, variables, {timeout_ms})` use the actual bundled Z3 WASM
solver. The adapter accepts quantifier-free Boolean and linear Int/Rational
arithmetic, conditionals, min/max and constant nonzero division. Variable bounds
are encoded as assumptions. Assumptions are checked for satisfiability before
the negated claim is checked. Inconsistent assumptions return
`inconsistent_assumptions`, never `proven_in_model`.

Results include the backend version, input hashes, duration, SMT-LIB text,
limitations and actual counterexamples when available. `proven_in_model` is a
solver result, not an independently checked proof certificate and not an
implementation-conformance claim. Nonlinear multiplication such as symbolic
`days × rate` is evaluated exactly at inputs but is unsupported by this initial
SMT adapter. Pricing bounds can be proved against a declared nonnegative base
price, with the binding to source recorded separately.

Expressions are bounded to 4096 nodes, depth 64, 128 operands per node and 512
variables. Inputs use bounded exact numeric strings; arithmetic is bounded to
8192-bit numerator/denominator results. Solver timeouts are 1–30000 ms per check.
The shared WASM instance serializes operations. `shutdownKernel()` releases its
worker threads for short-lived consumers.

Set/quantifier/reference/call semantics, Decimal rounding, optimization,
simulation and effectful execution adapters are explicitly unsupported. They
remain inspectable in canonical records and must never be labeled verified.

Implementation references: [official Z3 JavaScript bindings](https://github.com/Z3Prover/z3/tree/master/src/api/js)
and [high-level solver API](https://z3prover.github.io/api/html/js/interfaces/Solver.html).
