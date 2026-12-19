# Offline mathematical foundations

`foundations-0.2.0.clt.json` contains eight proposed definitions: restrictive
Boolean composition, half-open intervals, conservation accounting, sequential
capacity, graph paths, piecewise transformations, exclusive allocation and
idealized queue utilization. Each includes assumptions, examples and limits.
The CLT-authored entries are licensed under Apache-2.0 and remain local and
unreviewed. A software/content license does not establish mathematical proof or
model applicability. Actual verification creates separate evidence. Imported
third-party knowledge retains its own license; CLT's grant does not relicense it.

The original `foundations-0.1.0.clt.json` is retained unchanged as historical
release evidence, including its earlier UNLICENSED metadata. Version 0.2.0
records the owner's explicit Apache-2.0 grant for the CLT-authored definitions.
The two sample projects were explicitly migrated to new canonical revisions;
their previous records, package receipts and proof inputs remain available.

Both example projects import the same exact interval record. The rental project
models vehicle reservations; the hospital project models operating-room
scheduling. Sharing the interval formula does not establish concurrency safety
or justify applying either model in production.

Package imports validate schema, dimensions, hashes, revision pins, dependency
closure and visibility before writing. An import preview lists additions,
conflicts, assumptions and limitations. The import requires its manifest hash;
local material additionally requires a local-use acknowledgement. Existing
different records cause a conflict, including newer local overrides. Imports
persist prepared input and completed receipts as content-addressed artifacts;
an interrupted import can be retried without silently overwriting entries.
Importing a new record at a historical revision greater than one is explicitly
unsupported until a migration adapter exists.

Export previews include public entries by default. An explicit option includes
local entries for local use. Private entries, source bindings, operational
records, proofs and audit records are always excluded. Entries with dependencies
outside the selected abstract package are excluded. Local actor identities,
extension fields and local source paths are stripped from export metadata.
Review the actual abstract formulas, examples and assumptions before sharing;
the preview cannot infer whether arbitrary author-written text is confidential.

Hashes establish integrity, not identity, trust or scientific validity. Signed
packages, external dependency resolution, a network registry and publication
are not implemented. There are no network calls in import/export. Knowledge
updates require explicit review and a new evolution; imports never upgrade
laws silently.

Run `node --import tsx scripts/create-example.ts` to prepare the examples. The
script preserves existing source files and records and never invents evidence.
An existing 0.1.0 sample can be migrated explicitly with
`node --import tsx scripts/create-example.ts --migrate-authored-license`. The
migration checks exact old hashes, preserves revision archives, records a durable
receipt and refuses local overrides instead of silently replacing them. Normal
seeding does not perform this upgrade automatically.

## Cross-domain laboratory

[lab-0.1.0.clt.json](lab-0.1.0.clt.json) is a separate, unreviewed package with nine candidate claims in six domains. **Two claims are deliberately false** to test counterexample detection. The default lab reads the validated package. See the [model definitions](../packages/knowledge/src/models.ts) and [replay guide](../examples/lab/README.md). The regression suite compares exported content with the definitions after accounting for sanitized export provenance. Keep earlier versions immutable when publishing revisions.
