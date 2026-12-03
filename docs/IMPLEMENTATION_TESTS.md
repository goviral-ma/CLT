# Run a scoped implementation test

CLT now separates model/evaluation evidence from real implementation tests.
This pathway is opt-in through the launching host. The desktop does not grant
execution trust automatically, and an MCP client cannot supply commands.
Read the [adapter contract and threat model](../specifications/implementation-tests.md)
before enabling a profile.

First, state and review the independent requirement. For pricing, the example
requires a discount only **strictly after seven days**: with rate 100, day 7 must
return 700 and day 8 must return 720. Preserve this as a separate confirmed
requirement record. A model-bounds proof is conditional on its encoding; the test
must assert the independently stated boundary values.

Write a test using your existing runner. Include the implementation, test file,
oracle and every helper/configuration file used by the runner in the declared
source scope. CLT does not discover dynamic execution dependencies. The profile
must use a trusted absolute executable with an exact SHA-256, an argument array,+a relative project working directory, an explicit environment (no parent
environment is inherited), timeout and output limits.

An operator-selected JSON policy **outside the project** has this shape. Replace
the explanatory placeholders with actual identity, hashes and runner arguments:

```json
{
  "version": 1,
  "project": {
    "id": "project ID from clt context",
    "root": "/absolute/canonical/project/path",
    "worktree_id": "worktree ID from clt context"
  },
  "profiles": [{
    "id": "pricing-boundary",
    "name": "Independent pricing boundaries",
    "executable": { "path": "/absolute/trusted/node", "hash": "sha256:EXECUTABLE_SHA256" },
    "args": ["--test", "tests/pricing.test.mjs"],
    "cwd": ".",
    "environment": {},
    "timeout_ms": 5000,
    "output_limit_bytes": 65536,
    "source_paths": ["src/pricing.mjs", "tests/pricing.test.mjs"],
    "subject_ids": ["LAW-pricing"],
    "requirement_refs": [{ "id": "PRO-reviewed-pricing", "revision": 1, "hash": "sha256:REVIEWED_REQUIREMENT_SHA256" }],
    "required": true
  }]
}
```

`clt context` reports canonical project/worktree identity. `clt law show` and
`clt_get_object` expose exact record revisions/hashes. Use `shasum -a 256` on the
trusted executable to obtain its byte hash. The policy can be stored in a private
operator configuration directory; it is not a repository execution permission.
Do not put secrets in arguments or test output. Environment values are hashed
rather than copied into evidence, but a trusted test process can print them.

Preview and review the full policy before execution:

```sh
pnpm clt test-policy /absolute/private/clt-tests.json --path /absolute/project
```

Then explicitly start a stopped engine with that reviewed policy hash:

```sh
pnpm clt start /absolute/project --no-open \
  --test-policy /absolute/private/clt-tests.json \
  --expected-test-policy-hash sha256:REVIEWED_POLICY_SHA256
```

A running engine's policy cannot be changed through engine reuse. Stop it
explicitly before enabling or replacing a policy. The launching account's host
permissions apply. This is a trusted process, not an OS sandbox or human-approval
authentication mechanism.

Run a registered profile from the CLI, a matching law's Explorer inspector, or
the `clt_implementation_check` MCP tool with the exact project/profile identity:

```sh
pnpm clt implementation-check pricing-boundary --path /absolute/project
# Attach the check to an active evolution when applicable:
pnpm clt implementation-check pricing-boundary --path /absolute/project --evolution EVO-ID
```

Inspect the new evidence and its captured artifact. A success supports only the
declared cases and inputs. A test failure is separate from a model counterexample.
Missing executable, failed launch, timeout, excess output and inputs changing
during execution are explicit nonpassing outcomes. Test output remains local.

Change `> 7` to `>= 7` in a disposable pricing feature. Earlier source-bound
evidence becomes stale. Rerun the profile: the independent day-7 assertion must
fail. Changing the mathematical model must not change the oracle. Repair the
source and rerun; all earlier evidence stays available. For required profiles,
missing/failing/stale evidence blocks evolution completion. A later matching
check can supersede the earlier check for readiness while retaining its history.

The automated capability case is reproducible without cloud services:

```sh
pnpm exec vitest run tests/implementation-tests.test.ts
```

It exercises real Node processes, actual Z3 model bounds, the injected boundary
defect, independent-oracle resistance to model changes, repair, historical
evidence, execution failures and input races. Its durations are test diagnostics,
not a productivity study. It does not establish native host, general replay or
comparative impact acceptance.
