import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { apiErrorSchema, configSchema, dnaSchema, eventSchema, expressionSchema, objectSchemas, refSchema, statusSchema } from '../packages/spec/src/index.js';

import { implementationTestPolicySchema, implementationTestReceiptSchema } from '../packages/core/src/implementation-tests.js';
import { ruleCaptureSchema } from '../packages/core/src/rule-capture.js';

const directory = fileURLToPath(new URL('./schemas/', import.meta.url));
await mkdir(directory, { recursive: true });
const schemas = { ...objectSchemas, dna: dnaSchema, config: configSchema, expression: expressionSchema, reference: refSchema, status: statusSchema, event: eventSchema, 'api-error': apiErrorSchema, 'implementation-test-policy-v1': implementationTestPolicySchema, 'implementation-test-receipt-v1': implementationTestReceiptSchema, 'rule-capture-v1': ruleCaptureSchema };
for (const [name, schema] of Object.entries(schemas)) {
  const generated = zodToJsonSchema(schema, { name, target: 'jsonSchema2019-09', $refStrategy: 'root' });
  await writeFile(`${directory}${name}.schema.json`, JSON.stringify({ ...generated, $schema: 'https://json-schema.org/draft/2020-12/schema', $id: `https://clt.local/specification/0.1/${name}.schema.json` }, null, 2) + '\n');
}
