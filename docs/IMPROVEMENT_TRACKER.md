# Improvement specification v1.0 delivery

Scope: incremental improvements to the existing TypeScript/pnpm local alpha.
The production candidate target remains macOS Apple Silicon. This file maps the
2 December 2026 specification to implementation; it does not declare the program
complete or certify a release. “Implemented” describes the bounded code pathway;
acceptance involving people or native hosts remains separate.

| Requirement IDs | Owner | Dependencies | State and code/evidence | Unresolved acceptance |
| --- | --- | --- | --- | --- |
| CORE-01–07 | Core maintainers | Existing 0.1 contracts | Preserved: twelve record kinds, canonical YAML, seven pillars, shared engine, offline kernel, explicit advanced-adapter limits | Advanced backends remain unsupported |
| UX-01–02 | Explorer maintainers | Typed engine capture API | Partial: resumable project-scoped first-rule panel, exact path, initialization file preview, manual capture, review, explicit model/evaluation inputs, controlled-edit instructions | No formative participant study; initialization and agent handoff are separate existing panels |
| UX-03–04 | Explorer maintainers | Existing four views, evidence receipts | Implemented bounded pathway: main views preserved; contextual workflow; plain-language results, historical outcomes, exact changed source hashes, technical disclosure and captured artifacts | Native and broader accessibility acceptance |
| UX-05–06 | Explorer/core maintainers | Durable journal and evolutions | Existing honest unattributed source checkpoints and task readiness; no required mathematical rule for cosmetic edits | Grouped activity remediation remains partial |
| UX-07 | Explorer/desktop maintainers | Host bridge | Partial: native modal focus/keyboard semantics for new panels, cached-data notices, disconnected write controls, responsive layouts | Full keyboard and assistive-technology audit; native folder switching |
| DISC-01 | Core/MCP maintainers | Project/worktree identity | Added identity in snapshot/health/context; reused-engine identity verification; rule capture and test adapter reject mismatch before project reads | Actual installed-client discovery acceptance |
| DISC-02–03 | Core/Explorer maintainers | Existing typed records | Partial: manual capture distinguishes observed, agent-proposed and human-declared origins; pins selected source; adoption and evidence stay separate | General bounded multi-candidate agent discovery adapter |
| DISC-04–05 | Explorer/core maintainers | Revisions, hashes, bindings | Partial: accept/reject/defer law adoption, explicit revision editor, acceptance rechecks inspected source; rejected laws need separate reproposal; duplicate capture detection | General persisted discovery review queue, full library deduplication and applicability review |
| DISC-06 | Core maintainers | Problem schema | Preserved and tested: no-model capture saves a proposed problem and unknowns; text assumptions cannot silently become solver encodings | Interpretation adapter remains unsupported |
| CTX-01–02 | Core/MCP maintainers | Lexical index, canonical references | Added two-hop bounded graph retrieval, assumptions/rationale/current evidence, exact hash/revision retrieval pointers, scope/kind filters, identity/index generation, explicit record vs packet token estimates and overflow | Larger-corpus measurements; actual agent comprehension study |
| CTX-03–04 | Agent integration maintainers | Existing handoff/protocol | Existing identity-bound prompts and unattributed checkpoints preserved; new test evidence remains a separate adapter | Real Codex/Claude/Cursor interaction, unavailable-host study |
| VER-01–03 | Core/runtime maintainers | Host execution policy v1 | Added separate host-authorized test adapter; strict executable/arguments/cwd/environment/time/output scope; exact inputs, artifacts and replay dependency identity; timeout/missing runner/launch/output failures stay distinct | Desktop trust enrollment UI; OS resource isolation is not provided |
| VER-04–05 | Verification maintainers | Independently reviewed oracle | Partial: real pricing tests compare implementation with separately pinned requirement at days 7/8; model-bounds proof stays distinct | General model-output comparison adapter and generated/reviewed boundary candidates |
| VER-06 | Core maintainers | Required host profiles | Required test evidence blocks completion when absent/failing/stale; latest rerun can supersede prior checks for readiness while preserving every earlier record | Policy-driven archival closure remains unchanged; no verified completion claim |
| GOV-01–03 | Governance maintainers | Host-mediated human identity | Missing: enforced-law modifications remain blocked by existing safeguards | Real scoped human approval, expiry/cancellation/replay prevention, native review/application |
| REL-01–03 | Storage maintainers | Existing recoverable store | Existing transaction recovery, exact content/revision checks and worktree locks retained; new capture is one recoverable batch | Broader failure injection, branch/merge/rebase and simultaneous-agent matrix |
| REL-04 | Analyzer/runtime maintainers | Reconciliation scanner | Partial: watcher failure marks snapshot incomplete and triggers deterministic rescan; failed scans retain last snapshot as noncurrent; mutations/checks pause until recovery | Actual overflow/missed-event injection and journal-retention gaps |
| REL-05 | Analyzer maintainers | Scan correctness corpus | Existing full deterministic scans retained | Incremental indexing and separate last-good syntax analysis are missing |
| REL-06 | Storage maintainers | Isolated restore/checksums | Missing: no new backup/restore claim | Reviewed complete backup and isolated restore workflow |
| SHIP-01–04 | Release/host maintainers | M2 gates, host access | Existing unsigned macOS arm64 packaging remains alpha; initialization preview improved | Signing/notarization, clean installation/upgrade, real host matrix and native acceptance |
| SHIP-02 | Storage/release maintainers | Versioned compatibility | No canonical schema bump; new strict v1 host adapter contract; immutable history preserved | General migration preview/recovery and downgrade design |
| SHIP-05–06 | Release maintainers | Automated checks | Added CI for schemas/tests/typecheck/build and extension/desktop bundles; release checklist below | CI must actually run remotely; packaging and native gates are not inferred from YAML |
| PERF-01–03 | Performance maintainers | Fixed hardware/corpus/budgets | Not yet measured for release; deterministic benchmark script/budgets tracked separately when available | 1,000/10,000-file baseline, candidate comparison, p50/p95, solver/memory/UI budgets |
| PERF-04 | Core/Explorer maintainers | Safe diagnostic contract | Added local whitelist-based redacted summary with user preview/download; no external telemetry | Consent-based study collection remains unrun |
| KNW-01–02 | Knowledge maintainers | Existing versioned packages | Existing local pinned reuse/provenance/license checks retained | Explicit per-project applicability review UI and package-upgrade impact review |
| KNW-03 | Examples maintainers | Reproducible units/inputs | Existing guide examples remain explanatory, not empirical validation | New scientific calculation example and import/replay acceptance |
| IMPACT-01 | Verification/evaluation maintainers | Scoped implementation adapter | Repeatable injected pricing defect, actual detection, independent-oracle resistance to model change, repair and preserved history in integration tests | End-to-end human/agent time, review effort, calls and cost measurements |
| IMPACT-02–08 | Evaluation maintainers | Stable candidate, participants, independent oracle | Not conducted; no productivity, efficiency or scientific claims | A/B/C comparison, second representative repository, counterbalancing, pilot runs and raw redacted results |

## Milestones

- **M0:** requirement mapping and baseline established. See the dated validation
  entry for actual commands and the sandbox limitation found on the initial run.
- **M1:** useful manual first-rule/context/test-adapter pathways implemented;
  general agent proposal review and formative usability study still outstanding.
- **M2:** existing durability preserved and incomplete-scan handling improved;
  governance, complete recovery matrix, backups and performance gates remain open.
- **M3:** CI and release checklist added; no signed/notarized supported release
  candidate, clean-machine upgrade or installed-host certification is claimed.
- **M4:** regression capability demonstrated in tests; comparative impact and
  scientific/reuse acceptance remain unrun.

Owners above are maintenance roles, not claims that particular people have accepted
assignments. The repository must remain labeled alpha until its declared release
scope passes the remaining gates.
