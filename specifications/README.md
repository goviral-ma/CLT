# CLT specification 0.1

This directory contains the reference implementation's contracts. The supplied build brief describes the intended architecture; these files state the implemented data semantics. CLT remains a research proposal. A valid record is not proof that its claim is true.

These project-authored specification documents and schema implementations are licensed under Apache-2.0; see the repository LICENSE and NOTICE. Imported records retain their own explicit license and provenance. The software license does not establish a theorem, experimental result or permission to export private project data.

The canonical format is one UTF-8 YAML 1.2 document per object. `packages/spec` validates the restricted JSON data model at runtime. JSON Schemas in `schemas/` use draft 2020-12 and are generated from those validators with `pnpm schemas:generate`. Unknown record fields are rejected; application extensions belong in `extensions`. `schema_version` is always the string `0.1`.

The twelve record kinds are entity, axiom, state, transformation, objective, law, knowledge, problem, proof, decision, evolution and binding. DNA and config are separate root contracts. `createObject` is a convenience for constructing explicitly proposed/unverified records; applications must supply meaningful expressions, references and provenance before adopting or verifying them. Declared actor identity is not authentication.

## Canonical representation

`stableStringify` recursively orders object keys by JavaScript UTF-16 lexicographic order, preserves array order and string code points without Unicode normalization, serializes finite JSON numbers using ECMAScript JSON serialization, and normalizes negative zero to zero. Integer JSON numbers must be safe integers; larger integers and exact rational/decimal values use strings. Undefined, non-finite values, non-plain objects, cycles and excessive nesting are rejected. `canonicalHash` computes SHA-256 over the UTF-8 canonical JSON after removing the root-level derived `hash` field. Nested hashes remain semantically significant. Schema version remains in the hashed record.

YAML mappings have unique string keys. Aliases, anchors, non-core tags, executable tags, multiple documents, merge keys and prototype-related mapping keys are rejected. Input is limited to 2 MiB, depth 64 and 20,000 YAML value nodes. This is intentionally more restrictive than general YAML. Formatting/comments are not formal content and do not affect the canonical hash. Rewriting YAML may alter formatting; applications must preserve unrelated authored fields.

## References and statuses

References contain stable `id`, positive `revision` and optional `hash`. Cross-project references also contain namespace and pinned package version. Local semantic references must resolve to the exact revision; content hashes are checked when supplied. Proof/decision/finalized evolution references require hashes for replay. External provenance citations are descriptive source records and are not automatically treated as local dependencies. The validator reports unresolved external packages separately through the import workflow; it never declares their claims proven.

Status has independent origin, adoption, binding, evidence and implementation-conformance dimensions. `problem_status` is the problem workflow field; `status` retains the common orthogonal object status. A passing model check does not change implementation conformance. Historical evidence is retained and consumers mark it stale when inputs change. A finalized evolution is immutable at the storage boundary; any correction creates another record or revision outside finalized history.

## Expressions

The expression grammar contains typed literals, variables and pinned references; arithmetic, comparisons and Boolean operations; conditionals, min/max, membership, finite quantifiers and allowlisted calls. Arity is validated at the schema boundary. Literal validation requires Bool booleans, String strings, exact Int values and exact Rational values. Finite rational strings are decimal strings or fractions with nonzero denominator. Kernel validation separately checks declared variables, type compatibility, units, supported operations and division obligations. An expression being structurally valid does not imply a backend can execute or verify it. Unsupported types/operators return an explicit unsupported result from adapters.

Int and Rational arithmetic must remain exact. Units are explicit and are never silently converted. Decimal, time, sets, relations and other advanced types remain inspectable data until an adapter declares their semantics. Unknown expressions fail safely and cannot become proof evidence.

## Migration policy

Readers reject unsupported schema versions. Migration must create a backup, validate the source, present a proposed versioned transformation and preserve IDs and historical evidence. There is no automatic migration to a hypothetical future version. Hash changes invalidate dependent evidence. Breaking contract changes require a new schema version, compatibility notes and conformance fixtures. Production-grade migration tooling, signed package trust and independently checked proof certificates are future work.

## Open questions

The minimal mathematical primitive set, semantic equivalence between a model and arbitrary source, compositional guarantees, scalable causal rollback and research efficiency claims are not established by this schema implementation.
