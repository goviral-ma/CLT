# CLT — Computational Laws Theory

<a href="https://clt.osis.ma/"><img src="assets/branding/clt-logo-original.png" alt="Visit the CLT website" width="360" /></a>

**[Website · clt.osis.ma](https://clt.osis.ma/)** · [Quick start](#run-from-source) · [Desktop app](#desktop-application) · [Agent setup](#agent-integration) · [Contribute](#help-build-clt)

CLT helps developers and AI agents keep track of the rules behind their code. Store a rule alongside its assumptions, link it to source files, and see when a code change makes earlier verification results stale.

**Early alpha** · Runs locally · No cloud account required · [Apache 2.0](LICENSE)

## What does CLT check?

Suppose one rental ends at 10:00 and another starts at 10:00. Do they overlap?

The [rental example](examples/rental/README.md) counts the start of a booking and excludes its end. Under that rule, **the two bookings can touch without overlapping**. CLT uses Z3 to check that two ways of expressing the rule agree for every interval allowed by the model.

That distinction matters in a code review. The check establishes the math. You still need to test whether the booking system handles two simultaneous requests correctly.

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

### 3. Check the booking rule

In the second terminal, list the example's rules and check the one about overlapping bookings.

```sh
pnpm clt law list --path examples/rental
pnpm clt verify LAW-interval-separation --path examples/rental
```

Look for the verification result for `LAW-interval-separation`. When you're finished, stop the example with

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
