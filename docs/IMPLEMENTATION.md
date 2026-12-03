# CLT implementation tracker

The white paper is research context; the build specification is the architectural brief. Neither establishes scientific validity. This tracker records implementation and measured acceptance separately.

| Stage | Deliverable | State | Acceptance evidence |
| --- | --- | --- | --- |
| 1 | Versioned contracts, safe YAML, canonical hashes, expression grammar | Complete for 0.1 | 30 conformance tests; 19 generated schemas; 12 record-kind fixtures |
| 2 | Canonical store, derived SQLite, analysis, durable events, kernel, evolution, local API | Working bounded alpha | Real Z3, source impact/staleness, immutable history, index restart/rebuild, write-ahead recovery, security and pricing regressions pass; broader branch-switch/concurrency acceptance remains |
| 3 | Local CLI lifecycle and inspection | Working bundled runtime | Fresh-project CLI lifecycle tests, runnable bundled CLI, locked isolated production install with real solver and Explorer start/stop; Windows/Linux acceptance remains |
| 4 | Full MCP workflow over shared engine | Working protocol implementation | Independent official-SDK stdio client exercises all ten workflow tools, actual Z3, decisions, finalization and resources; 15 tools registered; installed agent-client configuration remains a user setup step |
| 5 | Four-view Explorer connected to live records | Browser verified alpha | All four views inspected; real model result updates live; authenticated session, desktop/mobile, light/dark and console checks pass; broader accessibility/interaction acceptance remains |
| 6 | VS Code integration | VSIX built; host gate pending | Shared Explorer, secure bridge and path tests pass; VSIX archive inspected; actual IDE installation/source navigation/lifecycle smoke not run |
| 7 | Offline versioned knowledge reuse | Local package pathway complete | Eight import/export/tamper/privacy/reuse tests; rental and hospital share exact interval knowledge pins; registry hosting and signatures remain unsupported |
| 8 | Electron application and reviewed agent setup | macOS arm64 local alpha built | DMG/ZIP built; packaged runtime passes initialization, actual MCP and Z3, exact configuration undo and engine shutdown; bounded native launch verifies renderer and IPC. Native visual/host acceptance and other platforms remain pending |
| 9 | Project-scoped agent handoff | macOS implementation | Shared desktop/Explorer discovery and change dialog, installed-app detection, identity-bound CLT prompts, Codex draft links and manual paste adapters. Embedded chat and continuous LLM discovery remain outside this release; installed-agent interaction acceptance remains pending |
| 10 | Basic in-app guide | Shared desktop/Explorer guide | Five short topics, first-project steps, three interactive learning examples and a searchable glossary. Offline, read-only and available before agent connection; examples are separate from project findings |
| 11 | Reviewed evolution completion | Finalization repair and UI | Exact problem pins, pre-write final-candidate validation, artifact-backed legacy resolution without history rewriting, shared readiness checks, live source diffs and reviewed Explorer finalization. Git push does not automatically close CLT records |

Detailed evidence is recorded in [VALIDATION.md](VALIDATION.md). This is an integrated local alpha, not completion of every acceptance gate in the full brief.

## Next acceptance milestones

1. Install the VSIX in a real supported VS Code host, configure its local runtime, and test source navigation, multi-root selection, engine reuse and deactivation.
2. Exercise branch switches, merges, rename ambiguity, watcher overflow and broader concurrent editing; add incremental indexing and benchmark larger projects.
3. Add an authenticated human approval adapter for enforced-law changes. Until then the API blocks their modification/finalization rather than inventing approval.
4. Expand model adapters and evidence import/replay only with declared semantics and tests. Nonlinear, temporal, optimization, simulation and effectful execution remain explicit unsupported pathways.
5. Complete native desktop visual acceptance, real agent-host reload checks, a clean-machine installer test, signing/notarization and Windows/Linux builds. The owner selected Apache-2.0; the public source repository is [goviral-ma/CLT](https://github.com/goviral-ma/CLT). No npm release is planned. Optional registry governance/signatures follow separately.

## Architecture decisions

- TypeScript and pnpm; React/Vite for Explorer, per the supplied brief.
- One local engine per real workspace root, a derived SQLite database using Node's built-in SQLite, and no cloud dependency.
- Canonical `.clt` YAML and immutable content-addressed evidence remain the authority. The index is disposable.
- Formal model evidence never implies implementation equivalence. Missing or unsupported checks remain explicit.
- API updates require both expected revision and the reviewed `record_hash`; same-revision human edits cannot be silently overwritten. Generic writes cannot create verified proof claims.
- Finalized evolution `result_dna_hash` identifies an exact normalized DNA artifact before adding its `current_evolution_ref` linkage. The artifact and hash scope are explicit; a separate durable event records the resulting linkage DNA hash, avoiding circular EVO/DNA hashes.
- No Git initialization, automatic commits, package publication or deployment is automatic. Desktop agent configuration changes must be reviewed and applied explicitly through the interface; validation uses disposable homes and does not modify real agent settings.
- The owner selected Apache-2.0 for CLT code, project-authored documentation and bundled CLT-authored definitions. Third-party licenses remain those of their packages and imported records. Contributions use Apache-2.0; no npm package publication is part of this milestone.

## Explorer design direction

1. Audience: developers and researchers inspecting system rules and real changes.
2. Tone: precise, calm, technical.
3. Layout: persistent four-view navigation, broad working area, focused record inspector.
4. Type: system sans for readable prose and monospace for identifiers, formulas and source.
5. Surfaces: cool gray canvas, white panels, ink typography and restrained teal accents; dark theme uses charcoal surfaces.
6. Motion: brief disclosure and event arrival transitions, respecting reduced-motion preferences.
7. Signature: a connected rule map that links formal records directly to source and evidence.

## Research and release limits

No efficiency benchmarks, cross-platform certification, arbitrary program equivalence, complete semantic inference, empirical physical validation, or scientific novelty are claimed. Acceptance targets in the brief become claims only after measured tests. Optional registry hosting, Lean certificates, other language adapters and production execution require separate work.

## Improvement specification v1.0 — 2 December 2026

The [requirement-by-requirement tracker](IMPROVEMENT_TRACKER.md) records M0–M4
owners, dependencies, implementation state, evidence and unresolved acceptance.
The current delivery extends the existing application with a resumable manual
first-rule workflow, source/revision-checked capture and adoption, richer bounded
agent context, explicit incomplete scans, plain-language evidence and a separate
host-authorized implementation test adapter. See its [operator guide](IMPLEMENTATION_TESTS.md)
and [versioned contract](../specifications/implementation-tests.md).

Required implementation tests participate in finalization readiness. Earlier
checks remain immutable and inspectable when a later rerun supersedes them for
the same subject/inputs or profile. The new CI configuration checks schemas,
tests, types and application bundles in disposable test homes. Its presence is
not evidence of a successful remote CI run or a signed installer.

The [release checklist](RELEASE_CHECKLIST.md) remains open. Human governance,
complete recovery/backup acceptance, clean-machine/native-host qualification,
performance baselines and participant/impact studies have not been completed.
