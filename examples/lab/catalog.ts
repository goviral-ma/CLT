import { readFileSync } from 'node:fs';
import { validateKnowledgePackage } from '@clt/knowledge';

/** The CLI experiments and newly seeded projects start from identical pinned records. */
export function catalog() {
  const path = new URL('../../knowledge-library/lab-0.1.0.clt.json', import.meta.url);
  return validateKnowledgePackage(JSON.parse(readFileSync(path, 'utf8'))).entries;
}
