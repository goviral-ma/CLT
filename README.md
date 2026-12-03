# CLT — Computational Laws Theory

<img src="assets/branding/clt-logo-original.png" alt="CLT — Computational Laws Theory" width="520" />

**Give your codebase a memory for why it works.**

Code changes fast. The rules it must obey, the assumptions behind a calculation, and the reasons for a decision are harder to keep in view—especially when humans and AI agents share the work. CLT explores a practical question: **what if those ideas lived beside your code as structured, versioned knowledge you could inspect and check?**

Computational Laws Theory is a local-first formal knowledge layer for existing software projects. It connects system models, mathematical rules, assumptions, decisions, verification evidence and semantic history to ordinary source files. Keep your editor and language; use the desktop app, CLI or MCP server to bring that context into your workflow.

- **Make rules explicit.** Capture constraints such as interval separation, resource capacity and pricing formulas with their assumptions.
- **Check supported models.** Use exact arithmetic, unit checks and Z3 to find counterexamples or establish a claim within its encoded model.
- **Keep the reasoning.** Link changes to decisions and evidence, and see when source edits make that evidence stale.
- **Give agents shared context.** Let MCP-connected agents retrieve declared rules and record what changed, why, and what remains unknown.

Built with TypeScript, React, Electron, SQLite, Z3 and MCP. Apache-2.0 licensed, with local storage and no required cloud service.

**Early alpha, open to builders.** If you enjoy developer tools, programming languages, formal methods or AI coding workflows, there is meaningful work to shape here. Start with the [rental example](examples/rental/README.md), explore the [specifications](specifications/README.md), or read [how to contribute](CONTRIBUTING.md). The supplied [white paper](CLT_White_Paper.docx) describes a research proposal; this implementation does not establish scientific novelty or efficiency gains.

## Help build CLT

We welcome useful bug reports, small fixes, clearer examples and thoughtful design discussions. You can contribute without being a formal-methods expert:

- **Developer experience:** improve onboarding, diagnostics, the Explorer and accessibility.
- **Agent workflows:** test MCP setup and real client behavior with Codex, Claude Desktop or Cursor.
- **Models and verification:** strengthen supported checks, assumption handling and counterexample explanations.
- **Examples and documentation:** show a real rule in a small, reproducible project and explain its limits.
- **Reliability and portability:** exercise recovery, dependency analysis and desktop behavior on more platforms.

Browse [issues](https://github.com/goviral-ma/CLT/issues), propose an idea, or send a focused pull request. For larger changes, open an issue first so we can agree on scope. The [implementation tracker](docs/IMPLEMENTATION.md) distinguishes working features from unfinished gates; [CONTRIBUTING.md](CONTRIBUTING.md) covers local setup and review expectations.

## Desktop application

CLT now has an Electron desktop application with native project selection, project initialization, the shared Explorer, diagnostics, background monitoring settings, and reviewed MCP configuration for Codex, Claude Desktop and Cursor. On macOS, **Work with agent** prepares a project-scoped discovery or change request and opens a supported agent application. Codex receives a project and draft prompt; other adapters use an explicit copy/paste workflow. It bundles Node.js, the engine and Z3; installed users do not need Node.js or a package manager.

The local macOS Apple Silicon alpha produces a DMG and ZIP under `apps/desktop/out/make/`. This build is unsigned and not notarized. Windows/Linux packaging is configured but has not been validated. See [desktop setup and build instructions](docs/DESKTOP.md).

New to CLT? Open **Your first rule** in Explorer for a resumable manual workflow: choose a feature, state a requirement, review exact source inputs, save validated records, and run a supported check. No external agent is required. You can also open **CLT guide** in the app or Explorer sidebar. It explains the basics with simple examples for people building with AI, scientists and mathematicians. You can read it before choosing a project or connecting an agent.

## Run from source

Requires Node.js 22.18 or later and pnpm 10.29.2. Node 22 prints an experimental warning for its built-in SQLite API.

```sh
pnpm install --frozen-lockfile
pnpm example
pnpm build
pnpm clt start examples/rental
```

The engine prints its loopback address and opens the Explorer. To connect, copy the local credential from this explicit command into the Explorer's session form:

```sh
pnpm clt session-token --path examples/rental
```

The credential is saved with owner-only permissions in `.clt/.local/engine.json`. It is not included in browser URLs. The Explorer exchanges it for a same-origin, HttpOnly, SameSite=Strict session cookie.

Initialize your own project without modifying its source, Git history or agent configuration:

```sh
pnpm clt init /absolute/path/to/project
pnpm clt start /absolute/path/to/project
pnpm clt status --path /absolute/path/to/project
pnpm clt stop --path /absolute/path/to/project
```

Initialization is additive and idempotent. Keep editing source with your existing editor or agent. CLT observes saved changes; it does not infer business intentions or silently rewrite laws.

## What works

- Strict versioned records for all seven architectural pillars, restricted YAML, generated JSON Schemas and canonical hashes.
- Revision-checked canonical storage, immutable revisions and finalized evolutions, content-addressed artifacts, recoverable multi-file writes and a durable event journal.
- Rebuildable SQLite WAL/FTS5 index, TypeScript/JavaScript declarations and static imports, declared dependency impact and source-linked evidence invalidation.
- Exact rational arithmetic, unit checks and actual Z3 verification of Boolean and linear integer/rational models. Proofs first check that assumptions are satisfiable.
- A shared local engine, authenticated HTTP/WebSocket access, CLI, 15 MCP tools, and the System, Activity, Evolution and Knowledge Explorer views.
- Offline, hash-pinned knowledge packages with preview, explicit local-use acknowledgment and tamper checks. Rental and hospital examples reference the same interval knowledge.

The [improvement tracker](docs/IMPROVEMENT_TRACKER.md) maps the new usability/reliability specification to delivered code and open acceptance gates. Inspect current acceptance evidence and unfinished gates in [the implementation tracker](docs/IMPLEMENTATION.md). Full protocols and compatibility policy are in [specifications](specifications/README.md).

## Agent integration

Preview client configuration without changing external files:

```sh
pnpm clt agent setup codex --path /absolute/path/to/project
```

Configure the client's stdio server using the preview, or run:

```sh
pnpm clt mcp --path /absolute/path/to/project
```

MCP reuses the running engine or owns one when needed. The working protocol is: retrieve actual task context, formalize meaningful behavior, begin an evolution, inspect impact, edit normal source, propose matching formal records, record rationale and real evidence, verify, and finalize with unresolved items. Actor names are declarations; they do not authenticate which human or agent made an edit.

Useful commands:

```sh
pnpm clt context "rental pricing" --path examples/rental --json
pnpm clt law list --path examples/rental
pnpm clt validate --path examples/rental
pnpm clt verify LAW-interval-separation --path examples/rental
pnpm clt evolution list --path examples/rental
pnpm clt rebuild-index --path examples/rental
pnpm clt doctor --path examples/rental
```

Run `pnpm clt --help` for the full command list. Example record IDs are listed by `law list`.

## Verification and limits

```sh
pnpm test
pnpm build
```

The original baseline contained 127 tests across 21 files; the improvement work adds dedicated workflow, retrieval and implementation-adapter regressions. See the dated validation report for the latest actual run. Integration tests open loopback sockets and launch CLI/MCP child processes. Run them in an environment permitting local listeners. No paid API, external AI service, cloud database, Git commit or deployment is required. See [validation evidence](docs/VALIDATION.md) for the scope and remaining gates.

Desktop acceptance is tracked in [the implementation tracker](docs/IMPLEMENTATION.md). The optional VSIX can be built with `pnpm extension:package` and needs a separately built local CLI runtime configured in VS Code user settings. No npm package release or npm publishing workflow is planned for this stage.

Model proof is conditional on its assumptions and encoding. It does not prove source equivalence, database atomicity, real-world accuracy or safety. Nonlinear symbolic multiplication, temporal/concurrent models, Lean certificates, optimization, simulation and general effectful execution return explicit unsupported results. A separate [host-authorized implementation test adapter](docs/IMPLEMENTATION_TESTS.md) can run reviewed executable/argument profiles with declared inputs and limits; model profiles never become shell runners. Numeric formulas can be evaluated exactly at supplied inputs. Structural analysis is conservative and dynamic dependencies remain unknown.

Automatic checkpoints record source changes with unknown authorship and intent. Finalization of changed enforced laws is blocked until a human approval adapter is available. Rollback is a preview; source restoration needs reviewed patches or Git operations. Remote knowledge hosting and public publication are not implemented. Redacted diagnostic summaries can be previewed and downloaded locally from Engine details. No telemetry is sent. No performance targets, cross-platform or IDE-host acceptance, complete mathematical coverage, or experimental research outcomes are claimed.

CLT source code, project-authored documentation and bundled CLT-authored definitions are licensed under [Apache-2.0](LICENSE). Contributions are welcome under the same license. Third-party dependencies and imported project knowledge retain their own licenses and notices. See [NOTICE](NOTICE), [contribution guidance](CONTRIBUTING.md) and [security guidance](SECURITY.md).
