# CLT — Computational Laws Theory

<a href="https://clt.osis.ma/"><img src="assets/branding/clt-logo-original.png" alt="Visit the CLT website" width="360" /></a>

**[Website · clt.osis.ma](https://clt.osis.ma/)** · [Quick start](#run-from-source) · [Desktop app](#desktop-application) · [Agent setup](#agent-integration) · [Contribute](#help-build-clt)

**What must stay true when a system changes?**

Computational Laws Theory (CLT) studies how people and AI agents can express requirements as mathematical claims, reuse them across domains and track the evidence as a system evolves. The local alpha connects those claims to software. The [white paper v0.4](apps/landing/public/CLT_White_Paper.pdf) ([Word](CLT_White_Paper.docx)) extends the research questions to factories, transport networks and cities.

[Explore the lab](examples/lab/README.md) · [Mathematical foundations and experiments](docs/RESEARCH.md)

## One change, two different answers

A simulation starts with three cells at **0, 100 and 0 °C**. An engineer doubles the time step. The simulation still conserves energy. Can we accept the change?

| Same elapsed time | Final temperatures in °C | Sum | Every cell within 0–100 °C? |
| --- | --- | --- | --- |
| Two small steps | 33, 34, 33 | 100 | Yes |
| One large step | 60, −20, 60 | 100 | **No** |

For equal heat capacities and insulated ends, the sum tracks energy. The second row is a counterexample to a different requirement. The website’s solver report checks both claims over all starting profiles in [0, 100]³ for one step at each coefficient. [Try it on the website](https://clt.osis.ma/#example) or [inspect the solver report](apps/landing/public/heat-results.json).

The same question arises in software. Two processes each request less than the available quota. Can both commit? The [lab](examples/lab) compares their admission rules, finds inputs where the answer changes and checks a real TypeScript guard against its model.

## Seven parts of CLT

| Pillar | Question to ask |
| --- | --- |
| System DNA | What are the system’s state, boundaries, objectives and obligations? |
| Mathematical knowledge | Which definitions can travel to another domain, under which assumptions? |
| Formalization | What precise statement captures the intended behavior? |
| Mathematical kernel | Can we evaluate it, prove it within a model or find a counterexample? |
| Reasoning and decisions | Why was this rule chosen, and what remains uncertain? |
| Evolution | Which guarantees survive a change? Which source links need fresh evidence? |
| Human interaction | Can a reviewer inspect the assumptions and challenge the conclusion? |

The [research audit](docs/RESEARCH.md) separates implemented mechanisms from open hypotheses. The examples include energy, independent failures, authorization, traffic flow, network paths, protocol states and production planning. The [original scheduling fixtures](examples/hospital) remain available for regression tests.

## Run from source

Use Git, Node.js 22.18 or later and pnpm 10.29.2. Node 22 may print an experimental SQLite warning.

### 1. Run the standalone experiments

```sh
git clone https://github.com/goviral-ma/CLT.git
cd CLT
pnpm install --frozen-lockfile
pnpm lab
```

Expect two deliberate counterexamples, five model proofs and two exact evaluations. The report also compares two guards, replays both heat trajectories and runs three finite searches. Use `pnpm --silent lab --json` for the machine-readable report.

### 2. Explore the records

```sh
pnpm example
pnpm build
pnpm clt start examples/lab
```

Leave the engine running. In another terminal, run

```sh
pnpm clt session-token --path examples/lab
```

Paste the token into Explorer’s session form. Keep it private. Open the composition problem and inspect its decision, proposed laws and source binding.

### 3. Check the two competing claims

```sh
pnpm clt verify LAW-joint --path examples/lab
pnpm clt verify LAW-separate --path examples/lab
```

The first gives `proven_in_model`. The second gives `counterexample`. For example, two requests for one unit each pass individual checks against a stock of one. A solver may return another witness. These checks write evidence in the local lab. The standalone experiments use the bundled definitions independently.

```sh
pnpm clt stop --path examples/lab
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

Run these commands from the CLT repository. Replace `examples/lab` to inspect another initialized project.

| Task | Command |
| --- | --- |
| Find records about stock | `pnpm clt context "stock" --path examples/lab --json` |
| Check engine status | `pnpm clt status --path examples/lab` |
| Validate records | `pnpm clt validate --path examples/lab` |
| Review changes | `pnpm clt evolution list --path examples/lab` |
| Rebuild the local index | `pnpm clt rebuild-index --path examples/lab` |
| Diagnose setup problems | `pnpm clt doctor --path examples/lab` |
| List all commands | `pnpm clt --help` |

## Verification and limits

- **Model checks** cover exact rational arithmetic, units, Boolean logic and linear integer or rational constraints. CLT checks that assumptions are satisfiable before attempting a proof. The SMT adapter excludes nonlinear symbolic multiplication, concurrency and temporal models. The lab also exposes exact synchronous state updates, explicit graph traversal and bounded integer maximization as library functions.
- **Source analysis** follows TypeScript and JavaScript declarations, static imports and declared links. Dynamic dependencies can remain unknown. A proof applies only to the encoded model and assumptions. Use the [implementation test adapter](docs/IMPLEMENTATION_TESTS.md) to run separately reviewed tests against code.
- **Change history** records automatic checkpoints without inferring authorship or intent. Changed enforced laws cannot be finalized until human approval is supported. Rollback previews changes. Restoring source requires a reviewed patch or Git.
- **Local storage** keeps versioned records and a rebuildable SQLite index on your machine. CLT sends no telemetry. Knowledge packages work offline. Remote hosting and publication remain unavailable.

See the [specifications](specifications/README.md) for the protocols and [validation report](docs/VALIDATION.md) for tested behavior and remaining gaps. The [white paper v0.4](apps/landing/public/CLT_White_Paper.pdf) ([Word](CLT_White_Paper.docx)) describes a research proposal. Scientific novelty and efficiency gains remain unproven.

## Help build CLT

Try the cross-domain lab, report a confusing diagnostic, improve accessibility or test an MCP client on your platform. Browse [open issues](https://github.com/goviral-ma/CLT/issues) and the [implementation tracker](docs/IMPLEMENTATION.md). For larger changes, open an issue first to discuss scope.

Run `pnpm test` and `pnpm build` before submitting a change. Integration tests need local sockets and child processes. See the [contribution guide](CONTRIBUTING.md), [improvement tracker](docs/IMPROVEMENT_TRACKER.md) and [security reporting guide](SECURITY.md).

## License

CLT source, project documentation and CLT-authored definitions are licensed under [Apache 2.0](LICENSE). Third-party dependencies and imported knowledge retain their own licenses. See [NOTICE](NOTICE).
