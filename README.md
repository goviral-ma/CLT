# CLT — Computational Laws Theory

<a href="https://clt.osis.ma/"><img src="assets/branding/clt-logo-original.png" alt="Visit the CLT website" width="360" /></a>

**[Website · clt.osis.ma](https://clt.osis.ma/)** · [Quick start](#run-from-source) · [Desktop app](#desktop-application) · [Agent setup](#agent-integration) · [Contribute](#help-build-clt)

CLT links rules to code so developers and AI agents can check assumptions and spot stale evidence.

**Early alpha** · Runs locally · No cloud account required · [Apache 2.0](LICENSE)

## 🕹️ How much is one more day of pinball?

You rent a pinball machine for **100.01 MAD a day**. Keep it longer than a week and the shop takes **10% off the entire bill**. On day seven, you’re one game away from beating the high score. What would an extra day cost?

| Rental | Calculation | Exact total |
| --- | --- | ---: |
| 7 days | 7 × 100.01 | 700.07 MAD |
| 8 days | 8 × 100.01 × 0.90 | 720.072 MAD |

The extra day costs **20.002 MAD**. That last digit is a fifth of a centime. The checkout only accepts whole centimes. Should the shop round each discounted day or round the final bill?

With nearest-centime rounding, those choices give **720.08 MAD** and **720.07 MAD** respectively. Both follow the same discount rule.

CLT evaluates the [proposed discount](examples/rental/README.md) exactly, leaving the rounding decision visible. The [current code](examples/rental/src/pricing.ts) still charges full price.

## Run from source

You'll need Git, **Node.js 22.18 or later** and **pnpm 10.29.2**. Node 22 may print an experimental SQLite warning.

### 1. Start the rental example

```sh
git clone https://github.com/goviral-ma/CLT.git
cd CLT
pnpm install --frozen-lockfile
pnpm example
pnpm build
pnpm clt start examples/rental
```

Leave this terminal running. The engine opens Explorer in your browser. If it doesn't open, use the local address printed in the terminal.

### 2. Connect Explorer

Open a **second terminal** in the CLT repository and run

```sh
pnpm clt session-token --path examples/rental
```

Paste the token into Explorer's session form. Keep it private and out of URLs, screenshots and issue reports.

### 3. Try the pinball puzzle

In the second terminal, run the proposed rule twice. `d` is the number of days and `r` is the daily rate in centimes.

```sh
pnpm clt verify LAW-long-rental-discount --path examples/rental --inputs '{"d":7,"r":10001}'
pnpm clt verify LAW-long-rental-discount --path examples/rental --inputs '{"d":8,"r":10001}'
```

Look for `70007` and `360036/5` in the results. CLT keeps the second value as a fraction so you can see the exact amount before rounding.

When you're finished, stop the example with

```sh
pnpm clt stop --path examples/rental
```

## Use CLT with your project

From the CLT repository, replace `/absolute/path/to/project` with your project's directory.

```sh
pnpm clt init /absolute/path/to/project
pnpm clt start /absolute/path/to/project
```

Initialization adds a `.clt/` directory and leaves your source, Git history and agent settings unchanged. Connect using the token command above with your project's path.

Open **Your first rule** in Explorer. Choose a feature, describe a requirement, review the source files it depends on, then save the rule and run a supported check. You can pause and resume without connecting an AI agent.

CLT tracks saved changes. You decide what those changes mean and when to revise a rule.

## Desktop application

The [desktop app](docs/DESKTOP.md) bundles Node.js, the engine and Z3. Open a project, read the **CLT guide**, or configure an agent from the app. On macOS, **Work with agent** prepares a task for your project. Codex opens with a draft prompt. Other supported clients use copy and paste.

The macOS Apple Silicon alpha produces an unsigned, unnotarized DMG and ZIP. Windows and Linux packaging remains unverified.

## Agent integration

CLT supports Codex, Claude Desktop and Cursor through the Model Context Protocol (MCP). Preview the Codex configuration without writing to your client settings.

```sh
pnpm clt agent setup codex --path /absolute/path/to/project
```

Use the preview to configure your client. To launch the MCP server directly, run

```sh
pnpm clt mcp --path /absolute/path/to/project
```

The server reuses a running engine or starts one as needed. For a change to a business rule, retrieve the relevant records, describe the new behavior and start an **evolution** (a record of the change). Review the impact, update the code and records, then verify the affected rules. Record the rationale, evidence and open questions before finalizing. Actor names are self-reported.

Styling, copy and straightforward UI changes with no affected formal rules can use relevant source/visual checks without formalization or an evolution. Verification attached to an evolution defaults to affected laws, avoiding unrelated project-wide model checks. Business rules, contracts, data and security changes retain the full workflow.

The System dashboard shows **Context token savings**: estimated tokens and percentage saved (or added) compared with the full records actually returned. The complete context response, including metadata, fits `max_tokens` unless required metadata alone exceeds it; overflow stays explicit. Counts persist locally from the updated engine onward. This measures context compression, not total AI usage or provider billing. See [the context protocol](specifications/protocols.md) for the calculation and limits.

## CLI reference

Run these commands from the CLT repository. Replace `examples/rental` to inspect another initialized project.

| Task | Command |
| --- | --- |
| Find records about pricing | `pnpm clt context "rental pricing" --path examples/rental --json` |
| Check engine status | `pnpm clt status --path examples/rental` |
| Validate records | `pnpm clt validate --path examples/rental` |
| Review changes | `pnpm clt evolution list --path examples/rental` |
| Rebuild the local index | `pnpm clt rebuild-index --path examples/rental` |
| Diagnose setup problems | `pnpm clt doctor --path examples/rental` |
| List all commands | `pnpm clt --help` |

## Verification and limits

- **Model checks** cover exact rational arithmetic, units, Boolean logic and linear integer or rational constraints. CLT checks that assumptions are satisfiable before attempting a proof. Nonlinear symbolic multiplication, concurrency and temporal models remain unsupported.
- **Source analysis** follows TypeScript and JavaScript declarations, static imports and declared links. Dynamic dependencies can remain unknown. A proof applies only to the encoded model and assumptions. Use the [implementation test adapter](docs/IMPLEMENTATION_TESTS.md) to run separately reviewed tests against code.
- **Change history** records automatic checkpoints without inferring authorship or intent. Changed enforced laws cannot be finalized until human approval is supported. Rollback previews changes. Restoring source requires a reviewed patch or Git.
- **Local storage** keeps versioned records and a rebuildable SQLite index on your machine. CLT sends no telemetry. Knowledge packages work offline. Remote hosting and publication remain unavailable.

See the [specifications](specifications/README.md) for the protocols and [validation report](docs/VALIDATION.md) for tested behavior and remaining gaps. The [white paper](CLT_White_Paper.docx) describes a research proposal. Scientific novelty and efficiency gains remain unproven.

## Help build CLT

Try the rental example, report a confusing diagnostic, improve accessibility or test an MCP client on your platform. Browse [open issues](https://github.com/goviral-ma/CLT/issues) and the [implementation tracker](docs/IMPLEMENTATION.md). For larger changes, open an issue first to discuss scope.

Run `pnpm test` and `pnpm build` before submitting a change. Integration tests need local sockets and child processes. See the [contribution guide](CONTRIBUTING.md), [improvement tracker](docs/IMPROVEMENT_TRACKER.md) and [security reporting guide](SECURITY.md).

## License

CLT source, project documentation and CLT-authored definitions are licensed under [Apache 2.0](LICENSE). Third-party dependencies and imported knowledge retain their own licenses. See [NOTICE](NOTICE).
