# Computational Laws Theory · Mathematical foundations and evaluation

This companion to [white paper 0.4](../CLT_White_Paper.docx) describes the executable scope of the current alpha. The central research question is whether carrying explicit obligations, decisions and evidence across changes improves real engineering outcomes.

## A contract for the implemented fragment

Fix a typed environment Γ. A valuation assigns each variable a value of its declared type, subject to its bounds. Units must agree for comparisons and addition. Multiplication and division combine units. The exact evaluator uses rational arithmetic. The solver covers quantifier-free Boolean and linear integer or rational formulas, with further restrictions listed in [the adapter](../packages/verification/src/solver.ts).

Let D be the valuations satisfying Γ and assumptions A. A guard G selects admissible valuations. A postcondition P may mention the next state through a specified update. For a relational update, include both states in Γ and the transition relation in A. A model check asks whether

**∀v ∈ D, G(v) ⇒ P(v).**

Check that D and the guarded region have witnesses. An empty region makes an implication vacuously true and cannot demonstrate a usable behavior. A successful proof also leaves open whether each admissible input has a successor. Totality, progress, fairness, real-world fit and implementation conformance require separate evidence.

### A rule for comparing revisions

Hold Γ, A, the transition interpretation and P fixed. Let O and N be the sets admitted by the original and new guards within D. Write F for the set where P fails.

**Transfer criterion.** If O ∩ F = ∅ then N ∩ F = (N ∖ O) ∩ F.

**Proof.** Partition N into the disjoint sets N ∩ O and N ∖ O. The first is contained in O, so its intersection with F is empty. Intersecting the partition with F gives the identity. Consequently a restriction preserves this safety property. An expansion requires checking all newly admitted cases. A restriction may remove required behavior, so lost cases still need review.

[compareGuards](../packages/verification/src/revision.ts) checks inclusion in both directions. Absence of differences means equivalence. A witness on just one side means expansion or restriction. Witnesses on both sides mean incomparable guards. The function checks old safety, the added region and the full new guard, returning all five solver reports. It can refute a proposed transfer with a new failure even when old safety remains unknown. Empty guards, inconsistent assumptions and inconclusive solver results must be inspected separately. An empty added region is expected for a restriction.

The experiment recomputes the old proof and the full new check. It makes no speedup claim. Reusing stored evidence would also require matching the original environment, assumptions, property, model semantics and evidence provenance. The standalone comparison does not silently promote a project's evidence.

### A change that fails in two domains

For nonnegative integer stock s and requests a,b, set O = {a+b ≤ s}, N = {max(a,b) ≤ s} and P = {s−a−b ≥ 0}. Every new case in N ∖ O violates P. At fixed s, N contains (s+1)² pairs. O contains the sum of 1 through s+1, so **s(s+1)/2** newly admitted pairs fail. At s = 10 this gives the website's 55 amber cells. For budgets above ten the website truncates both axes at ten.

In authorization, let O = approved ∧ ¬revoked, N = approved and P = ¬revoked. The witness has both flags true. Adding ¬revoked as an environmental assumption makes the guards equivalent. That assumption would need an independent justification. The same set identity applies in both domains even though the variables, witnesses and operational controls differ.

### Composition and interference

For n simultaneous additive withdrawals from one snapshot, nonnegative closing stock is equivalent to Σ aᵢ ≤ s. Separate local checks aᵢ ≤ s suffice only when combined with another constraint that enforces the sum. One sufficient contract allocates budgets bᵢ with aᵢ ≤ bᵢ and Σ bᵢ ≤ s. Summing inequalities proves the guarantee. Concurrent readers using stale snapshots fall outside this argument. The executable fixture checks n = 2.

### A second derivation from heat diffusion

The single-step matrix for three equal cells with insulated endpoints is

```text
      [ 1−r     r      0   ]
M(r)= [  r     1−2r    r   ]
      [  0      r     1−r  ]
```

Each column sums to one, preserving the sum. Each row sums to one. For 0 ≤ r ≤ 1/2 every row is a convex combination, so all cells remain in the initial interval. Conversely r > 1/2 gives a negative center for (0,100,0), and r < 0 gives a negative endpoint for the same input. Thus the interval condition is sharp for this update. Induction gives the bounds over repeated synchronous steps. The solver checks only r = 3/10 and 3/5 for one step. Neither conservation nor boundedness establishes numerical accuracy.

### Exact trajectories and finite search

[traceSteps](../packages/verification/src/trace.ts) applies every right-hand side to the same old state. Each variable needs exactly one update with matching type and units. The returned trajectory includes the initial state and stops at the first bound violation. Limits are 1,000 steps and 10,000 scalar samples. The lab replays (0,100,0) → (30,40,30) → (33,34,33) and (0,100,0) → (60,−20,60). These are concrete executions. The one-step solver checks establish the separate quantified results.

[Finite search](../packages/verification/src/finite.ts) enumerates a Cartesian product of bounded integer intervals using mixed-radix indexing. Each index visits exactly one point. Keeping the largest feasible score encountered yields a maximum after the last index. Ties retain the first point. The adapter rejects more than 32 axes or 10,000 points. It makes no claim about values outside the box.

Directed breadth-first search appends each newly reached state once. The first path to a target has minimum edge count. When the queue is exhausted, the visited set contains the start and is closed under the supplied edges, witnessing unreachability of an absent target. The limit is 10,000 edges. This checks an explicit graph. It cannot infer missing protocol transitions from source.

## What is distinctive, and what precedes it

Counterexample-based comparison has precedents in [Maoz, Ringert and Rumpe on semantic model differencing](https://arxiv.org/abs/1409.2485). [Lahiri, McMillan and Hawblitzel on differential assertion checking](https://www.microsoft.com/en-us/research/publication/differential-assertion-checking/) compare program versions relative to assertions. The set identity, convexity argument and finite algorithms above use established mathematics.

The candidate CLT contribution is a testable workflow. A declared requirement leads to competing pinned claims, a decision, a source binding, a report of changed admissions and separate conformance tests. The [lab](../examples/lab/README.md) makes those artifacts inspectable. The comparison report currently runs outside Explorer. Independent comparison with existing workflows is needed to establish an advantage. The literature examples above do not constitute an exhaustive novelty review.

## Seven-pillar audit

| Pillar | Inspect today | Remaining test |
| --- | --- | --- |
| System DNA | [Typed records and references](../packages/spec/src/index.ts) and lab identity | Independently reconstruct intended semantics across unrelated systems |
| Mathematical knowledge | [Versioned packages](../knowledge-library), assumptions, limits and examples | Measure review cost and incorrect reuse under changed units or boundaries |
| Formalization | [Problem, decision and two candidate laws](../scripts/create-lab.ts) | Blindly assess translation errors, omitted requirements and ambiguity |
| Kernel | [Exact and symbolic checks](../packages/verification/src) plus finite search | Validate additional fragments independently and check scalability |
| Reasoning | Pinned decisions, deductions and uncertainties | Measure explanation accuracy. Causal inference needs separate models |
| Evolution | [Scope and staleness tests](../tests/evolution-finalization.test.ts) plus standalone guard comparison | Assess missed dependencies and false alarms on independent changes |
| Human interaction | Explorer, CLI and agent integration | Evaluate comprehension, accessibility and trustworthy review authority |

## Reproducible evidence

From the repository root after installation, run

```sh
pnpm lab
pnpm test tests/lab.test.ts
pnpm test tests/evolution-finalization.test.ts tests/knowledge.test.ts
```

The [lab tests](../tests/lab.test.ts) compare 16 ordered guard revisions with an independently listed finite oracle, check the source guard on 11³ inputs, test contradictory assumptions and unsupported formulas, and compare observed outcomes with expected positive and negative controls. These small deterministic fixtures can reveal regressions in the implementation. They cannot estimate the effect of CLT on developers or agents.

## Benchmark for the eight hypotheses

Compare CLT with a matched workflow using source control, tests, written requirements and direct solver access. Keep the task, starting revision, tool versions, model, time allowance and acceptance criteria fixed. Assign equivalent variants in counterbalanced order to reduce learning effects. Start with shared inventory and authorization, then add a held-out model such as heat diffusion. Include both faulty changes and harmless rewrites. Freeze the expected behavior and an independent grading rubric before revealing the assigned workflow.

| Hypothesis | Task and independent assessment | Recorded outcome |
| --- | --- | --- |
| H01 | Reconstruct each domain's typed variables, assumptions and boundary cases from records | All required semantics preserved per domain |
| H02 | Predict whether two changes compose, including interference and unchanged cases | Agreement with independent oracle |
| H03 | Repeat a change after initial setup and one maintenance edit | Total tokens across setup, retries, review and maintenance |
| H04 | Recover the governing rule revision and reason for an edit | Correct historical trace within a fixed time limit |
| H05 | Classify a blinded mix of injected faults and harmless controls | Classification accuracy per case, stratify faults and controls |
| H06 | Explain a witness and identify one claim outside the model | Blindly graded answer with no unsupported causal claim |
| H07 | Transfer a reviewed definition to another domain | Minutes including applicability review and corrections |
| H08 | Deliver a complete change against the same hidden acceptance tests | Correctness and total elapsed minutes reported separately |

Use `pnpm benchmark path/to/pairs.json` with an array of matched observations. The [strict input schema](../examples/lab/benchmark.ts) requires unique trial IDs, domain, two independent Boolean judgments and complete measures for both arms. The following is a **synthetic format example only**.

```json
[{
  "id": "format-only",
  "domain": "inventory",
  "semanticsPreserved": true,
  "compositionCorrect": false,
  "baseline": {
    "correct": true, "tokens": 100, "traceCorrect": true,
    "regressionClassifiedCorrectly": false, "explanationCorrect": true,
    "formalizationMinutes": 4, "totalMinutes": 9
  },
  "clt": {
    "correct": false, "tokens": 120, "traceCorrect": true,
    "regressionClassifiedCorrectly": true, "explanationCorrect": true,
    "formalizationMinutes": 4, "totalMinutes": 8
  }
}]
```

H01 and H02 are direct judgments. H03–H08 use paired differences where positive values favor CLT. Zero and negative outcomes remain visible. Charge actual work through timeout for unfinished tasks and mark unsuccessful outcomes false. Retain raw logs, task variants, fault labels and adjudications separately with the trial ID. Missing measurements must be recovered or disclosed as missing before analysis. Do not substitute zero for unmeasured tokens.

The scorer groups individual pairs by domain. It does not establish significance, make causal claims or compute monetary savings. Before a study, preregister sample size, exclusions, primary outcomes, minimum meaningful effects and analysis accounting for repeated participants and tasks. Publish uncertainty, adverse outcomes and replications. No comparative participant or agent trials are bundled. With no input, the command reports zero trials.
