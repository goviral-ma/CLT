# Security and local trust

CLT currently targets a single trusted local workspace. Repository content and imported packages are untrusted data. Agent actor names are declared provenance, not authenticated identities. Do not use this alpha to enforce production, financial, physical or safety-critical operations.

The engine binds to `127.0.0.1`, validates Host and Origin, requires a random per-session credential for versioned APIs and WebSocket access, and sends no broad CORS headers. Store `.clt/.local` outside Git. Keep the session credential private; restarting the engine rotates it.

Canonical paths reject traversal and symlinks. YAML rejects aliases, executable/custom tags, duplicate keys and unsafe prototype keys. Expressions have size/depth budgets and never use eval. Verification exposes supported built-in model checks; there is no arbitrary shell command endpoint. Explorer renders untrusted strings as text.

Source scans exclude common secret paths, hidden files, dependency/build directories and known binary formats. This is not a general secret scanner. Configure include/exclude paths before observing a sensitive repository. Durable source snapshots remain in `.clt/artifacts`; apply your normal repository access and retention controls. Do not ingest secrets or production personal data.

Offline knowledge export previews exclusions. Private records, source bindings and runtime evidence are not exported. Registry publication is unavailable. Explicitly review applicability, license, assumptions and hashes before imports. Local visibility requires an acknowledgment even when the entry's license permits redistribution; visibility and copyright permission are separate. `UNLICENSED` imported material carries no redistribution grant. CLT's Apache-2.0 license does not relicense third-party or private project content.

## Desktop and agent configuration

Electron renderers run sandboxed with context isolation and no Node integration. Native operations use a narrow validated IPC interface; engine credentials stay in the main process. Project access starts with a native folder selection. The application does not expose a generic shell execution interface.

Agent setup previews only the managed CLT entry, preserves unrelated configuration, and binds writes to the reviewed file hash. Backups and receipts live in private application data. Undo requires the current file to match CLT's recorded result and refuses conflicting subsequent edits. A successful MCP test verifies CLT's server independently; it does not authenticate an installed agent or confirm that agent loaded its configuration.

The local macOS alpha is unsigned and not notarized. Signing, clean-machine installation, native visual checks and Windows/Linux acceptance remain release gates. See [desktop instructions](docs/DESKTOP.md) and [validation evidence](docs/VALIDATION.md).

macOS agent handoff launches only known, locally installed application bundles through argument-separated native commands. A Codex draft contains the selected project path, task and CLT workflow; it does not contain engine credentials or unrelated client settings. Opening an agent does not submit a task or modify the clipboard. Explicit copying replaces the clipboard with the prepared instructions. The agent retains its own sandbox, source-access and approval controls. Generated instructions require verification of the MCP project's DNA identity before any mutation; they do not guarantee agent compliance or complete semantic extraction.

## Recovery

Stop the owned engine gracefully before maintenance. Back up `.clt` and source files. SQLite in `.clt/.local` is disposable; `clt rebuild-index` restores it from canonical records and durable history. Do not delete artifacts, revision archives or journals as if they were caches.

Canonical multi-file mutations use durable transaction manifests. Startup rolls interrupted writes forward only when each file matches its recorded before or after hash. A conflicting human edit blocks recovery and preserves every version; inspect the manifest and content-addressed artifacts before manually reconciling. Do not force overwrite a conflict.

The journal checks sequence and chained checksums. An incomplete trailing write is preserved separately and recovered; checksum corruption blocks startup. Checksums detect accidental corruption, not an attacker who can rewrite all local project data. Finalized evolutions and archived revisions cannot be changed through the engine.

For interleaved writes from concurrent engines, stop all engines and preview `clt repair-journal --path <project>`. Repair accepts only complete records with valid checksums and matching identities, known earlier parents, and valid branch sequences. Apply the reviewed result with `--apply --expected-journal-hash <journal_hash>`. It preserves all events in file order, assigns contiguous sequences and new chained checksums, and saves the complete original journal beside it as `.before-repair-<hash>` before replacement. Event IDs, timestamps, actors and payloads remain intact. Invalid checksums, missing parents, duplicate events and incomplete tails require separate investigation and are refused.

If the engine reports a stale lock, verify the recorded process is no longer alive before changing lock files. PID reuse is handled conservatively. Never run destructive Git reset as an automatic recovery action.

Stale engine locks are reclaimed under an exclusive `.clt/.local/engine.lock.recovery` guard. If a process crashes during this brief operation, subsequent startup fails closed; inspect the guard's recorded PID and verify that process has exited before removing the guard and retrying.

## Optional implementation test execution

Model/evaluation profiles never run repository commands. The separate host test
adapter is disabled unless the launching host explicitly supplies a reviewed,
project/worktree-bound policy. Repository YAML and MCP requests cannot register
commands. CLI policy files must resolve outside the selected project and startup
requires the previewed policy hash. This is host opt-in, not authenticated human
approval or an OS sandbox; trusted test processes retain the launching account's
permissions. Enforced-law governance still requires its missing dedicated adapter.

Arguments are arrays with `shell: false`; the environment is an exact allowlist.
The adapter checks executable hashes, declared source/requirement pins, time and
output limits, then revalidates inputs before recording success. All execution
outcomes and bounded output stay local. Avoid secrets in arguments/environment
or runner output. See [the threat model](specifications/implementation-tests.md)
for resource and replay limitations. Redacted diagnostic export uses a whitelist
and requires a user preview/download; it performs no network publication.
