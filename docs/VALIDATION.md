# CLT 0.1 alpha validation

Validation recorded on 30 November 2026 on macOS, Node.js 22.21.1 and pnpm 10.29.2. Results are implementation evidence, not validation of the CLT research hypotheses.

## Automated acceptance

`pnpm test` completed successfully: **127 tests across 21 files**. Integration tests ran with permission to open loopback listeners and launch local child processes.

| Suite | Tests | Evidence |
| --- | ---: | --- |
| Specification | 30 | Twelve record kinds, DNA/config, safe YAML, types, hashes, exact references and fixtures |
| Kernel | 14 | Real Z3 interval/implication checks, anti-vacuity, counterexamples, rational pricing, units and unsupported fragments |
| Storage | 6 | Idempotent initialization, optimistic concurrency, immutable revisions, path confinement, journal recovery, derived index and structural analysis |
| Engine | 4 | Evolution/verification lifecycle, binding staleness, restart/rebuild, impact, bounded context and authenticated API |
| Recovery | 2 | Interrupted multi-file transaction roll-forward and preservation of conflicting human edits |
| Security | 7 | Exact assumption pins, mandatory-law review, session symlinks, renamed-file collisions, reproducible DNA snapshots, untrusted proof claims and same-revision edits |
| Pricing | 1 | Real source/formula evolution, seven/eight-day boundaries, exact fractional quotes, decision linkage, frozen historical source diff and manual-regression staleness |
| Live events | 1 | Actual saved edit, authenticated WebSocket delivery and reconnect replay |
| CLI | 3 | Fresh project initialization twice, validation/diagnostics, shared engine start/reuse/stop and reviewed journal repair |
| MCP | 1 | Independent SDK stdio client; ten-tool workflow, actual proof, decisions, finalization and resources |
| Knowledge | 8 | Pinned package import/export, privacy exclusions, tamper rejection, reviewed manifests and cross-domain reuse |
| Extension | 3 | Webview bridge and source-navigation confinement |
| Bundled CLI | 1 | Distribution bundle execution, retained `node:sqlite`, new-project initialization and validation |
| Agent setup | 9 | Disposable client homes, comment preservation, preview-bound writes, private backups, collision handling, locks and conflict-bound undo |
| License migration | 3 | Apache metadata, preserved historical knowledge bytes, transactional upgrades preserving source/history/local overrides |
| Desktop | 7 | IPC allowlist, trusted frames, checksummed private runtime, relative dependency links, path rejection, native selection/init gate, registry/settings, removal behavior and configuration-gated agent launch |
| Desktop bundle | 1 | Native Electron import retained in main and both preloads; npm launcher excluded; preload bridge execution |
| Agent handoff | 6 | Exact Codex project/prompt encoding, installed bundle/scheme checks, Cursor/Claude argument arrays, platform rejection, source-backed CLT prompts, cross-project/URL/command rejection; launches use a fake executor |
| Evolution finalization | 10 | Problem pins, strict final-candidate validation, artifact-verified legacy resolution preserving historical bytes, missing/wrong/corrupt snapshot rejection, live source previews, read-only readiness, revision/stale guards and explicit unknown outcomes |
| Journal repair | 3 | Reviewed repair preserves events/original bytes; rejects corrupt or foreign history; stale-lock concurrency |
| Agent connection | 7 | Configuration-before-test ordering, restart status, manual retesting and failure reporting |

## Build and distribution checks

- Strict TypeScript checking and the production React/Vite/CLI build pass.
- All direct dependency versions are pinned; the pnpm lockfile is retained.
- The desktop runtime includes pinned Node v24.22.3 and locked production dependencies. `scripts/smoke-desktop.ts` passed against both the prepared and packaged runtime: dependency resolution stays in its private deployment, project initialization and engine monitoring work, reviewed configuration applies and undoes byte-for-byte, an independent MCP client discovers 14 tools, actual Z3 verification succeeds, and owned engines stop.
- The baseline local CLI archive contained the engine/MCP runtime and Explorer and passed a locked standalone install. npm-format distribution is now retired in favor of the approved Electron desktop installer milestone; no npm release was published.
- The unsigned local VSIX was built with official `@vscode/vsce`, and its ZIP integrity, entry point, shared UI assets and absence of environment files/source maps were inspected.
- Frontend license texts accompany the Explorer and VSIX; installed runtime packages retain their own notices. The owner has selected Apache-2.0 for CLT-authored code and content; root LICENSE and NOTICE preserve the grant separately from third-party notices.
- Electron macOS arm64 `.app`, DMG and ZIP were built. The packaged runtime keeps pnpm dependency links relative, independent of build-machine paths. Installers are unsigned and not notarized.
- `hdiutil verify` validated the DMG; `unzip -tq` found no ZIP errors. SHA-256 sums accompany the installers. Packaged Apache LICENSE/NOTICE and third-party notices were checked; source maps and environment files are absent from the application archive. The optional VSIX was rebuilt with the current Apache license and shared bridge. Obsolete npm-format artifacts were removed.
- A bounded launch of the actual packaged application passed: its renderer finished loading and its sandboxed IPC bridge connected. The maximum observed process count was four, including helpers; the check closed the application and cleaned its temporary home/data afterward.
- An initial packaging error bundled Electron's npm launcher, causing recursive app launches. All task-owned instances were stopped. The corrected build externalizes the native `electron` import; a build guard and regression test reject the launcher in all three entrypoints. `desktop:check-app` checks the packaged archive before launch, limits observed process counts and terminates its test instance automatically.

## Desktop manual acceptance

Native visual inspection could not run because the computer-use service failed to start. Renderer/IPC startup and controller/runtime behavior were tested independently; these do not establish visual quality, native folder-dialog interaction, tray usability, clean-machine installation or successful reload inside an installed agent host. Real user agent configuration files were not changed during validation.

Desktop 0.1.1 adds shared desktop/Explorer agent handoff. TypeScript and both Vite builds pass. Actual read-only app detection recognized the local Codex-capable `ChatGPT.app` by bundle identity and URL scheme, while reporting Cursor/Claude absent. Agent launch tests use an injected executor: no agent chat was opened or submitted in tests. Discovery/change prompts require the exact MCP project identity, actual source bindings, recorded evidence and explicit unsupported coverage. The extended runtime smoke checks project readiness and real identity-bound prompt generation; installed-agent end-to-end interaction remains a manual gate.

Desktop 0.1.2 adds the shared offline beginner guide. TypeScript and production Explorer/desktop builds pass. The built guide was opened through the browser before any project/agent connection, using generated UI assets only. All five topics, three learning examples, glossary filtering, FAQ expansion and Escape dismissal were exercised. Changing order quantity from 3 to 4 updated the example total from 36 to 48; the science and average examples showed 6 metres and 4 respectively. Visual inspection covered the default 1280×720 viewport and a 760×700 narrow Mac window; the guide and content had no horizontal overflow at the narrow size. Inherited centered text was corrected. This is browser verification of the shared guide, not a full native desktop or accessibility audit. The guide milestone retained the then-passing 106-test suite; its guide-only changes used build, browser and package checks. The later evolution-completion acceptance below expands the full suite.

## Browser verification

The actual local Explorer was inspected through the browser, with canonical rental-example data. Verification covered the session credential form/cookie flow, System graph and inspector, Activity, Evolution empty state and Knowledge. Clicking the interval-law check ran actual Z3 and added a visible `proven_in_model` evidence record and durable events without a page refresh.

Layouts were inspected at 1280×800 and 390×844, in light and dark themes. The narrow layout had no document-level horizontal overflow. Theme and viewport overrides were restored. No browser console warnings or errors were observed in this session. Source/evolution before-and-after behavior is additionally covered by the pricing integration test; a full browser automation suite has not been established.

## Evolution completion acceptance

Desktop 0.1.3 repairs evolution finalization. The full suite passed **116 tests across 19 files**, including 10 new lifecycle/legacy-reference regressions. Read-only CLI validation of the affected project resolved the old missing problem pin from its verified snapshot without changing canonical/history bytes. An isolated copy reproduced finalization while retaining all three unknown/unsupported checks and preserving the earlier finalized record exactly. The real evolution was left open at the user's request because newer edits were in progress.

The new browser review flow was exercised against a disposable local engine: an open record showed one live source change, the reviewer added an unresolved note, and explicit finalization changed the badge to finalized without a page reload. Both the unknown model check and the added note remained in the closed record. This test did not finalize the user's project. TypeScript and the production build pass; native visual/host acceptance remains separate.

The 0.1.3 packaged-runtime smoke passed project initialization, actual MCP and Z3, an unpinned input problem resolved to an exact hash, readiness, explicit finalization, agent configuration undo and shutdown. The bounded packaged-app startup check passed with four observed app/helper processes and closed its isolated instance. DMG verification and ZIP integrity checks passed; packaged UI/runtime repair content and release checksums were inspected. The installed 0.1.2 app and the user's active engine were not replaced or restarted during this repair.

## Branding acceptance — 1 December 2026

The supplied full logo is retained byte-for-byte and packaged in both desktop and Explorer assets. The app icon uses a direct crop of the left-hand symbol, with proportional scaling, a white rounded tile and transparent outer corners. Native ICNS extraction produced a valid 1024×1024 image with alpha; the packaged bundle's icon matches the generated ICNS exactly. Window, menu-bar and favicon assets derive from the same original.

The connection screen, Explorer sidebar and guide symbol were inspected in the browser; both light and dark themes loaded the logo correctly. A short-window sidebar adjustment keeps navigation reachable with the larger wordmark. The full suite passed 127 tests across 21 files, TypeScript/production builds passed, and the packaged runtime and bounded native startup checks passed. DMG/ZIP integrity and packaged logo/icon bytes were verified. The installed app and real project/agent settings were not changed.

## Unverified gates

Real VS Code host installation, source reveal and lifecycle acceptance; Windows/Linux behavior; larger-project performance targets; extensive branch-switch/merge/watcher-overflow/rename acceptance; full accessibility auditing; external agent-client setup; public registry/signature workflows; authenticated human governance; advanced solver/simulation/execution adapters; and scientific/efficiency benchmarks remain unverified or unimplemented. These are tracked separately from the passing local alpha pathways.

## Improvement specification delivery — 2 December 2026

Environment: macOS Apple Silicon (`darwin/arm64`), Node.js **22.21.1**, pnpm
**10.29.2**. These are development/build checks, not a clean-machine installer or
installed-client acceptance claim. No canonical schema version was changed.

The initial restricted baseline ran 127 tests: **124 passed and 3 failed** because
loopback listeners were denied (`listen EPERM`) in CLI/MCP/WebSocket integration.
The complete suite was then run with local listener permission. The final
`pnpm test` passed **146 tests across 24 files** in **122.94 seconds**. No skipped
tests or paid/external model calls were needed. Earlier intermediate failures
were resolved before this final run; older counts elsewhere describe historical
builds, not this build.

New behavioral coverage consists of:

- **8 workflow/diagnostic checks:** validated batched first-rule capture, real Z3,
  missing interpretation/text-assumption honesty, pre-read identity blocking,
  stale-source/duplicate rejection, adoption/rejection review guards, fresh
  verification pins, failed-scan recovery preserving human bytes, strict API
  inputs/idempotency, and whitelist-based diagnostic redaction.
- **4 context/connection checks:** linked assumption and decision retrieval,
  exact revision/hash pointers, explicit compact/full-packet budget reporting,
  supported scope/include filtering and rejection, mandatory-law overflow,
  MCP filter propagation, mismatched engine rejection before project-record
  requests, and legacy identity-only fallback for graceful upgrade/stop.
- **7 implementation-adapter checks:** actual Node test execution and real Z3
  model bounds; injected `> 7` → `>= 7` regression makes prior evidence stale and
  fails the independently reviewed day-7 assertion; changing the model does not
  change the independent oracle; repair permits completion while earlier
  evidence remains; identity/policy/request guards; timeout/output/missing
  executable/hash failures; input changes during execution cannot pass;
  unavailable replay policy after restart; repository-policy rejection and
  exact independent requirement review pins. The process receives an explicit
  environment rather than inherited test secrets.

Commands completed successfully:

```sh
pnpm schemas:generate
pnpm typecheck
pnpm test
pnpm build
node apps/desktop/scripts/build.mjs
pnpm extension:build
git diff --check
```

Three new generated schemas describe rule capture and the strict version-1 host
policy/receipt contracts. Existing schema files were unchanged. Existing engine,
storage, recovery, security, pricing, official-SDK MCP, live-event, desktop bundle
and extension tests continued to pass. CI configuration was added, but no remote
CI run, DMG/ZIP rebuild, installer signing or notarization is claimed here.

The production Explorer build was inspected in a disposable local project through
its actual credential/cookie and live-event flow. The guided workflow selected a
source file, captured an independently stated pricing requirement, paused/resumed
its draft, reviewed exact inputs, saved ordinary records and evaluated days 7 and
8 at rate 100 to exact outputs **700** and **720**. The UI explicitly stated that
this evaluates the model and does not execute the implementation. A controlled
edit to the disposable source changed both earlier evidence records to stale; the
inspector retained the historical result and showed exact checked/current source
hashes. Captured output and the redacted diagnostic preview were opened. Escape
closed native modal panels. No browser console warnings/errors were observed.

Responsive inspection covered 1280×800, 550×698 and 390×844, including light/dark
appearance; no horizontal overflow was found. A nested modal-scrolling issue was
corrected and checked again: the body scrolls while the modal/footer stays within
the viewport. Temporary appearance/viewport overrides were restored. The QA tab
and local engine were closed and their disposable project removed. These checks
are browser evidence for shared UI, not a complete native or accessibility audit.

No user project was initialized, no installed application was replaced, and no
real agent configuration was changed by this validation. The connected CLT tool
available at task start appeared to serve another project and was not used for
mutations. Unrelated white-paper edits in the shared workspace were retained.

Remaining release gates are explicitly mapped in [IMPROVEMENT_TRACKER.md](IMPROVEMENT_TRACKER.md)
and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). General agent proposal review,
authenticated human governance, backup/restore and broad branch/concurrency
acceptance, clean installation/upgrade, installed-client acceptance, performance
baselines, participant studies and comparative impact evaluation remain open.

## Updated installable 0.1.5 — 2 December 2026

Following the request for an installable, the local macOS arm64 DMG and ZIP were
rebuilt as desktop **0.1.5** with the improvement code and current Explorer.
`pnpm desktop:make` completed after allowing the pinned Electron packaging
download outside the network-restricted sandbox. The bundled Node/runtime was
prepared from its pinned archive and locked dependencies.

Both prepared and packaged runtime smoke checks passed: disposable project
initialization, engine monitoring, reviewed configuration apply/undo, actual MCP
and Z3, exact problem pins/readiness/finalization, private dependency confinement
and owned-engine shutdown. `pnpm desktop:check-app` passed native renderer and
sandboxed IPC startup, with a maximum of four build-owned processes; it closed
its isolated test instance afterward. Packaged CLI bytes match the current build,
the bundle identifies itself as 0.1.5, and its runtime Explorer includes the new
first-rule workflow. DMG checksums and ZIP integrity passed; updated SHA256SUMS
accompanies the artifacts.

Files: `apps/desktop/out/make/dmg/arm64/CLT.dmg` and
`apps/desktop/out/make/zip/darwin/arm64/CLT-darwin-arm64-0.1.5.zip`.
This is an unsigned, non-notarized local alpha installer. It was not installed
into Applications, uploaded or published. Clean-machine upgrade/native visual
acceptance and the open release gates remain separate.
