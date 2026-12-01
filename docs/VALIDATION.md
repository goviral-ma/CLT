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
