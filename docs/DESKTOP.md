# CLT desktop alpha

The Electron application bundles a platform-specific Node.js runtime, CLT engine, MCP server, Z3 and Explorer. Installed users do not need npm, pnpm, a separate Node installation or an AI API key. CLT connects an existing supported agent application to its own MCP server; it does not install that agent or arbitrary third-party MCP servers.

## Local macOS build

The validated target is macOS Apple Silicon (`darwin/arm64`). Local artifacts are:

- `apps/desktop/out/make/dmg/arm64/CLT.dmg`
- `apps/desktop/out/make/zip/darwin/arm64/CLT-darwin-arm64-0.1.5.zip`

Open the DMG, copy CLT into Applications, then open CLT. This local alpha is unsigned and not notarized; clean-machine installation and platform security prompts have not been validated. Signing and notarization remain release gates. Build and installer output is excluded from Git.

## Learn the basics in the app

Choose **CLT guide** in the desktop sidebar or Explorer sidebar. On the desktop welcome screen, choose **New to CLT? Start here**. A guide link is also available in the agent dialog and the browser Explorer's connection screen. It works offline and does not require an agent connection or a selected project.

The five short sections explain CLT, first-project setup, interactive examples, Explorer results and common words. Examples cover an order total, a constant-speed distance estimate and a simple average. They are clearly labeled learning examples rather than findings from your project. The guide distinguishes saved-file observation, agent proposals, assumptions, source links, evidence and model checks in basic language.

## Configure a project

1. Select **Choose a project folder** or **Add project**. Select an existing local folder using the native picker.
2. Review the folder and name. A new project requires explicit initialization, which adds `.clt` data alongside its source.
3. Open **Agents & MCP** and choose **Set up CLT** for a supported client.
4. Review the configuration location, server command and arguments, then apply the preview. CLT checks that the file has not changed since preview, preserves unrelated entries, and saves a private backup.
5. Restart or reload the agent client as needed. **Test server** independently checks CLT's actual MCP handshake, project identity and tools; it does not confirm the other application loaded its settings.
6. Open **Explorer** to inspect System, Activity, Evolution and Knowledge using the shared local engine.

Supported configuration adapters are Codex, Claude Desktop and Cursor. VS Code uses the optional VSIX and manual runtime configuration; the desktop interface does not write its settings. Detection reports local configuration/app evidence, not an authenticated connection. No real user client settings were modified in automated checks.

## Ask an agent to work on the project

On macOS, **Work with agent** is available from the desktop project screen, Agents & MCP, and the desktop Explorer sidebar. The dialog shows actual indexed file/law/binding counts and checks installed application bundles separately from saved MCP settings.

1. Choose **Discover laws & equations** for an existing project. This prepares a source-preserving discovery task: inspect source/tests, propose justified formal records, link them to current source hashes, and record assumptions, supported checks and unknowns. An optional focus narrows the discovery.
2. Alternatively, choose **Ask for a change** and describe the behavior you want. The prompt asks the agent to maintain source, formal records, bindings, evidence and evolution together.
3. Select an installed, configured client. Expand **Review agent instructions** to inspect the workflow. If setup is needed, return to Agents & MCP and apply the reviewed configuration. After an app upgrade, a new persistent helper version can require refreshing the saved MCP entry there.
4. **Open Codex** opens a new local chat using its documented `codex://threads/new` link with the absolute project path and draft prompt. Review the project and press Send yourself. If the installed client does not preserve the draft, **Copy instructions** provides a fallback. Codex bundles named `Codex.app` or `ChatGPT.app` are recognized by their bundle identity and `codex` URL support.
5. **Open Cursor** opens the selected project folder; copy and paste the instructions into its Agent chat. **Open Claude Desktop** opens the app; copy and paste the instructions into a chat and confirm its tools can access project source before requesting changes. Opening either app does not submit a prompt.
6. Return to Explorer. Saved source and `.clt` changes appear through the running engine's event stream. New semantic records appear when the agent actually proposes/persists them through MCP. Existing evidence can become stale when its bound source changes.

Opening an agent never writes the clipboard; **Copy instructions** does so only when clicked. App launch uses a fixed allowlist of local bundle identities and `/usr/bin/open` with argument arrays. The renderer cannot supply an executable, arbitrary URL or a different project to an Explorer window. MCP availability still needs to be confirmed in the agent after reload; a saved config is not a live connection.

CLT currently performs deterministic source observation and structural analysis, with detailed TypeScript/JavaScript symbol/import support. It does not automatically infer business meaning or arbitrary mathematical semantics. Discovery is an agent task, and its proposals need supporting source, explicit assumptions and appropriate checks. Formal models and source bindings do not establish implementation equivalence. Unsupported languages/models and incomplete coverage must remain explicit.

This release hands off to existing agent applications. It does not embed an agent runtime or in-app chat, install other MCP servers, or continuously run an LLM after every saved edit. Codex link behavior is documented in [the official chat deep-link reference](https://learn.chatgpt.com/docs/reference/commands#chats).

## Finish an evolution

An evolution is a CLT history record. **Open in CLT** means that record has not been closed; it does not report whether an AI agent is still running. Finishing a coding task, committing or pushing does not automatically finalize it.

In Explorer, choose **Evolution → Review and finalize**. The inspector checks readiness and shows blocking issues, open questions and a preview of source changes since the evolution began. Select **Review finalization**, add any remaining unknowns, then choose **Finalize CLT record** when the task is finished. Current revision checks prevent a stale review from silently overwriting a newer record. Keep the record open while edits continue.

Finalization saves immutable history. It does not turn unknown or unsupported model checks into successful proofs. Failed/stale evidence, unverified evidence, invalid references and required human review remain blockers. A code-only change can be closed with its lack of implementation verification explicitly recorded.

Version 0.1.3 also fixes missing problem-reference hashes produced by the older finalizer. Legacy references resolve only when a checksum-verified saved source manifest pins the exact original problem revision and hash. Existing finalized records and archives remain byte-for-byte unchanged; new finalizations record the resolution metadata. CLI validation uses the same rules. MCP `clt_explain` includes evolution readiness so agents can report the exact reason a record remains open.

Install the update when current edits are finished. Restart the project's CLT engine and reload connected agent clients so they use the new runtime. Engines started independently of the desktop are intentionally not stopped when the desktop quits. For a source-run engine, use `pnpm clt stop --path /absolute/path/to/project`, then reopen Explorer in the updated desktop app. A readiness message identifies an older engine if it is still running.

Use **Undo** to restore a saved CLT configuration change. If the file changed afterward, CLT refuses to overwrite it; inspect the reported conflict and backup. Removing a project from the desktop list preserves its source and `.clt` data. Removing a project does not automatically undo client configuration.

**Settings & about** controls automatic monitoring and whether CLT stays running after its last window closes. Quit CLT to stop engines it owns. Engines that were already running independently are reused and are not stopped by desktop shutdown.

## Local files

Electron's application-data directory holds the project list, preferences, versioned helper runtimes, configuration backups and operation receipts. On macOS the default location is `~/Library/Application Support/CLT`. Generated MCP entries point to this persistent helper runtime, so closing or relocating the GUI does not make them depend on a transient build path. Keep that application data while the entries are configured.

Project models, source snapshots, evidence and durable history remain in the project's `.clt` directory. `.clt/.local` contains disposable indexes and private local session state; exclude it from Git. Do not delete durable evidence as if it were a cache. See [security and recovery guidance](../SECURITY.md).

## Build and check from source

Use the pinned pnpm version and Node.js 22.18 or newer. Native maker dependencies on macOS require Xcode Command Line Tools. Runtime preparation downloads a checksum-pinned official Node archive and installs locked production dependencies; building requires network access or a populated local cache/store.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm desktop:make
```

The makers produce artifacts for the host platform. Windows and Linux makers and runtime pins are configured but have not passed platform acceptance. Cross-platform installer support is not yet a verified release claim.

Run the controller/runtime acceptance check against the prepared runtime, or pass a packaged runtime directory:

```sh
pnpm desktop:smoke
pnpm desktop:smoke apps/desktop/out/CLT-darwin-arm64/CLT.app/Contents/Resources/runtime
```

On macOS, use the bounded packaged startup check:

```sh
pnpm desktop:check-app
```

It statically inspects the packaged Electron imports before launching one app, watches its process count, checks renderer/IPC startup, then closes it. It uses temporary application data and an isolated agent home. This is not a visual test. Native visual inspection remains pending because the computer-use service was unavailable.

Build guards and a regression test reject Electron's npm launcher in main/preload output, preventing the recursive launches found during initial packaging. Keep these checks when changing bundler configuration.

## Open-source release

CLT-authored code and content use Apache-2.0. Preserve `LICENSE`, `NOTICE`, bundled Node's license and third-party notices in distributed artifacts. Contributions follow [CONTRIBUTING.md](../CONTRIBUTING.md). Historical/imported knowledge retains its recorded license; migrations do not rewrite archived bytes.

The owner will create the GitHub repository. Publish source and reviewed desktop installers there when release gates pass; no npm publication is configured. Signed macOS releases also need a validated signing procedure for the bundled Node helper and its manifest checksums. Automatic updates, a third-party MCP marketplace and remote registry publishing are not implemented.
