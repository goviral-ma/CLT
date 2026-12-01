# Contributing

Thanks for helping build CLT. Bug reports, documentation, small examples, usability improvements and verification work are all welcome. You do not need a background in formal methods to contribute.

## Your first contribution

1. Browse [open issues](https://github.com/goviral-ma/CLT/issues) or open one describing a reproducible bug or concrete idea. Discuss larger changes before implementing them.
2. Fork [goviral-ma/CLT](https://github.com/goviral-ma/CLT), clone your fork, and create a branch for your change.
3. Install Node.js 22.18 or later and pnpm 10.29.2, then run:

```sh
pnpm install --frozen-lockfile
pnpm example
pnpm test
pnpm build
```

4. Make a focused change. Add or update tests when behavior changes; documentation fixes should keep examples and links accurate.
5. Open a pull request explaining the problem, resulting behavior, validation and any remaining limits. Link the related issue when there is one.

Try `pnpm clt start examples/rental` to explore the local engine and UI. Desktop build instructions are in [docs/DESKTOP.md](docs/DESKTOP.md). Good starting areas include clearer guide examples, reproducible bug reports, accessibility improvements and testing desktop or MCP setup on your platform. See [README.md](README.md#help-build-clt) for contribution areas and [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) for current gaps.

## Engineering expectations

Use the pinned Node/pnpm environment, run `pnpm install --frozen-lockfile`, then `pnpm test` and `pnpm build`. Tests involving the engine need loopback socket permission. Keep schema generation reproducible with `pnpm schemas:generate`.

Start changes with the relevant specification and implementation tracker. Preserve canonical YAML compatibility, existing user files and immutable history. Add migrations rather than silently rewriting old records. Use typed engine operations; CLI, MCP and Explorer must not develop independent law semantics.

Test the actual failure a change addresses. A passing test is test evidence, a solver result is model evidence, and implementation conformance needs a separate argument. Preserve unknowns and assumptions. Do not fabricate proof artifacts, benchmarks, causality or author identity.

Use deterministic analysis for background operations. Do not add external telemetry, model calls, network publication, automatic commits or unrestricted command execution. Package upgrades must include compatible versions, a lockfile update and a third-party license review.

CLT source code and project-authored documentation are licensed under [Apache-2.0](LICENSE). Contributions intentionally submitted for inclusion are offered under that same license, as described in section 5 of the license. A separate contributor license agreement is not required for the initial project workflow. Submit only material you have the right to contribute and preserve third-party attribution and license notices.

Keep contributions focused, explain the behavior change, and include the relevant test result and known limits in the pull request. Do not include credentials, personal data, local agent configuration or private project knowledge. Imported knowledge keeps its own license and visibility; CLT's license does not relicense it.

Be respectful and specific in issues and reviews. Critique ideas and behavior, welcome questions, and avoid posting anyone's private information.

Desktop installers and source releases are the distribution plan; there is no npm package release or npm publishing workflow at this stage.
