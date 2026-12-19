import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

// One row per matched pair. Reject missing outcomes instead of silently dropping unsuccessful tasks.
const nonnegative = z.number().finite().nonnegative();
const measure = z
  .object({
    correct: z.boolean(),
    tokens: nonnegative.int(),
    traceCorrect: z.boolean(),
    regressionClassifiedCorrectly: z.boolean(),
    explanationCorrect: z.boolean(),
    formalizationMinutes: nonnegative,
    totalMinutes: nonnegative,
  })
  .strict()
  .refine((m) => m.formalizationMinutes <= m.totalMinutes);
const trial = z
  .object({
    id: z.string().trim().min(1),
    domain: z.string().trim().min(1),
    baseline: measure,
    clt: measure,
    semanticsPreserved: z.boolean(),
    compositionCorrect: z.boolean(),
  })
  .strict();

export function benchmark(data: unknown) {
  const rows = z.array(trial).parse(data);
  if (new Set(rows.map((t) => t.id)).size !== rows.length) throw new Error('Duplicate trial ID');
  const domains = [...new Set(rows.map((t) => t.domain))].sort();
  const groups = domains.map((domain) => {
    const samples = rows.filter((t) => t.domain === domain);
    const pairs = samples.map(({ id, clt, baseline, semanticsPreserved, compositionCorrect }) => ({
      id,
      H01: semanticsPreserved,
      H02: compositionCorrect,
      H03: baseline.tokens - clt.tokens,
      H04: Number(clt.traceCorrect) - Number(baseline.traceCorrect),
      H05: Number(clt.regressionClassifiedCorrectly) - Number(baseline.regressionClassifiedCorrectly),
      H06: Number(clt.explanationCorrect) - Number(baseline.explanationCorrect),
      H07: baseline.formalizationMinutes - clt.formalizationMinutes,
      H08: {
        correct: Number(clt.correct) - Number(baseline.correct),
        minutes: baseline.totalMinutes - clt.totalMinutes,
      },
    }));
    return { domain, pairs };
  });
  return { trials: rows.length, domains: domains.length, groups };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = process.argv[2];
  console.log(JSON.stringify(benchmark(file ? JSON.parse(readFileSync(file, 'utf8')) : []), null, 2));
}
