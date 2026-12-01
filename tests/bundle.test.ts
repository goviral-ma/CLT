import { afterEach, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
const run=promisify(execFile);let root:string|undefined;
afterEach(async()=>{if(root)await rm(root,{recursive:true,force:true});});
it('builds a runnable distributed CLI retaining the required node:sqlite builtin',async()=>{
  await run(process.execPath,[resolve('node_modules/tsup/dist/cli-default.js'),'--config',resolve('tsup.config.ts')],{timeout:30000});
  const cli=resolve('dist/cli/index.js');const help=await run(process.execPath,[cli,'--help'],{timeout:10000});expect(help.stdout).toContain('local-first formal knowledge');
  expect(await readFile(cli,'utf8')).toContain('from "node:sqlite"');
  root=await mkdtemp(join(tmpdir(),'clt-bundle-'));
  const initialized=await run(process.execPath,[cli,'init',root,'--json'],{timeout:10000});expect(JSON.parse(initialized.stdout).initialized).toBe(true);
  const validation=await run(process.execPath,[cli,'validate','--path',root,'--json'],{timeout:10000});expect(JSON.parse(validation.stdout).valid).toBe(true);
});
