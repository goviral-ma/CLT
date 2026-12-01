# Hospital scheduling example

This hypothetical operating-room model imports the same hash-pinned interval
knowledge as the rental project. The pure `overlaps` function checks positive
half-open integer intervals. A real hospital system would additionally need
validated clinical requirements, resource identities, privacy controls and an
atomic scheduling transaction. Those controls are outside this fixture.

The bundled model starts unverified. Run an actual kernel check to create
evidence; sharing a mathematical definition does not establish implementation
or operational correctness.

CLT-authored example code and definitions are licensed under Apache-2.0. The
sample preserves the prior knowledge revisions and explicit migration receipt.
