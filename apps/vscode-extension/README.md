# CLT Explorer for VS Code (prototype)

The extension embeds the same built React Explorer as the standalone browser.
A typed request bridge forwards a bounded, allowlisted HTTP surface through the
extension host. The webview never receives the local session credential and its
CSP prohibits direct network connections. Activity is relayed from the durable
engine journal every second, with cursors, disconnect state and resync signals.

Commands initialize a project, start or reuse its engine, open each of the four
Explorer views, reveal indexed source and diagnose setup. Multi-root workspaces
use a project selector. No CLT operation starts in an untrusted workspace. Remote,
container, virtual workspaces and IDE forks are explicitly unsupported until
tested. Source navigation resolves symlinks and confines the result to ordinary
source inside the selected project; it cannot reveal `.git`, `.clt`, environment
files or dependency directories through a symlink.

Build the repository, then run:

```sh
node apps/vscode-extension/build.mjs
pnpm --dir apps/vscode-extension run package
```

The package command creates `dist/clt-explorer-0.1.0.vsix` at the repository root.
It is an unsigned local prototype package and is not published. You may install
it through **Extensions: Install from VSIX** when ready to run the host checks.

The extension requires a separately built local CLT runtime. Set `clt.cliPath` in
VS Code **user settings** to the absolute `dist/cli/index.js` path; set
`clt.nodePath` if Node.js 22.18+ is not on PATH. Repository settings cannot choose
the executable. Development extension hosts default to this repository's built
CLI. The extension uses argument arrays and never forwards arbitrary commands
from the webview. It stops only engine processes it launched when deactivated;
an already-running shared engine is reused and left under its existing owner.

Launch an Extension Development Host with this folder as
`--extensionDevelopmentPath`. Select a trusted local sample project, run
**CLT: Open Explorer**, navigate all four views, reveal a source binding, change
source externally and confirm activity and evidence staleness. Open a second
Explorer and verify that it reuses the existing engine. On uninstall, canonical
`.clt` records must remain intact.

This source/build has automated bridge and path-confinement checks. A real
VS Code host installation, source navigation and lifecycle smoke test are still
required before declaring the Stage 6 acceptance gate complete. No Marketplace
publication or universal IDE compatibility is claimed.
