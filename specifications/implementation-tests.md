# Scoped implementation tests, adapter v1

This is a separate host-authorized adapter. The model/evaluate profiles keep their
existing semantics. No YAML record, MCP argument, repository configuration, agent
name or proof claim can register a command. This contract does not provide the
human approval required for protected laws.

A host may pass an explicit `ImplementationTestPolicy` to `Engine.open`. CLI hosts
may preview an operator-selected policy outside the project with `test-policy`,
then start an engine using `--test-policy` and `--expected-test-policy-hash`.
The latter is an explicit execution opt-in by the launching host. CLT does not
authenticate a human through these flags. The host's existing process permissions
and review of executable project content remain the execution boundary. Desktop
engines do not enable this adapter automatically. Reusing an engine cannot silently
change its policy.

The strict version-1 policy binds the canonical project path, project ID and
worktree ID. Each named profile declares an absolute executable and its SHA-256,
an argument array, a confined working directory, an exact environment allowlist
(nothing inherited), a wall timeout, an output byte limit, included source paths,
subject IDs and exact independent requirement references. All executable input
files, including test/oracle helpers, must be included in source paths. Dynamic
dependencies are not automatically discovered. Required profiles additionally
block evolution finalization when their evidence is missing, failed or stale.

Only a registered profile ID, expected profile hash and expected project identity
can be supplied to `/v1/implementation-check`. The server scans before execution,
checks requirement pins, snapshots declared source/model/profile inputs, and
launches with `shell: false`. Timeout and output limits terminate the process group
on supported macOS/Linux hosts. Windows execution is explicitly unsupported.
This is a trusted test process, **not an OS sandbox**: it can exercise the privileges
of the launching account. Memory/CPU isolation, network isolation, arbitrary program
equivalence and automatic production execution are not delivered.

Evidence uses the existing `proof` schema with method `test`; its engine-created,
versioned adapter artifact records command/profile identity, environment fingerprint,
backend versions, exit code/signal, duration, declared input hashes, replay inputs
and bounded stdout/stderr. No raw environment values are written to canonical
records or artifacts. The host must exclude secrets from test output before running.
`passed`, `failed`, `timeout`, `output_limit`, `missing_runner`, `launch_failed` and
`input_changed` are distinct. Only exit 0 with unchanged pinned inputs is passing.
Failed launch/timeout/output truncation cannot become tested evidence. A passing
profile supports implementation behavior only within its declared cases and scope.
A failed process is not a counterexample to the mathematical property.

Before recording a pass, declared source and canonical inputs are checked again.
Historical artifacts and evidence remain immutable. Changing the host profile,
removing the adapter or changing any declared input makes earlier evidence stale;
it does not rewrite history. Replay requires the exact executable hash, host policy,
source/model/requirement inputs and dependencies. Unavailable dependencies must be
reported rather than replaced with a guessed passing result.
