// Run with pnpm exec tsx apps/landing/heat.mjs from the repository root.
import { prove, shutdownKernel } from "@clt/verification";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

const op = (op, ...args) => ({ op, args });
const lit = value => ({ op: "literal", type: "Rational", value: String(value) });
const names = ["left", "center", "right"];
const variables = Object.fromEntries(names.map(name =>
  [name, { type: "Rational", minimum: 0, maximum: 100 }]));
const initial = names.map(name => ({ op: "var", name }));
const sum = cells => op("add", ...cells);
const bounded = cells => op("and", ...cells.flatMap(t =>
  [op("le", lit(0), t), op("le", t, lit(100))]));

// Equal heat capacities, no boundary flux. Each interface transfers r times
// the temperature difference, using the old temperatures on both sides.
function advance([a,b,c], r) {
  const ab = op("mul", lit(r), op("sub", a, b));
  const bc = op("mul", lit(r), op("sub", b, c));
  return [op("sub", a, ab), op("sub", op("add", b, ab), bc), op("add", c, bc)];
}
const report = [];
try {
  for (const r of ["3/10", "3/5"]) {
    const next = advance(initial, r);
    const energy = await prove([], op("eq", sum(initial), sum(next)), variables);
    const range = await prove([], bounded(next), variables);
    assert.equal(energy.result, "proven_in_model", energy.reason);
    assert.equal(range.result, r === "3/10" ? "proven_in_model" : "counterexample", range.reason);
    report.push({r, variables, energy, range});
  }
  await writeFile(new URL("./public/heat-results.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
} finally {
  await shutdownKernel();
}
