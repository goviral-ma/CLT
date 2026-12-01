import {expect,it}from'vitest';
import {execFile}from'node:child_process';
import {promisify}from'node:util';
import {readFile}from'node:fs/promises';
import {resolve}from'node:path';
import{runInNewContext}from'node:vm';
import{createRequire,isBuiltin}from'node:module';
const run=promisify(execFile),require=createRequire(import.meta.url);
it('keeps native Electron imports external and never embeds its recursive npm launcher',async()=>{
  await run(process.execPath,[resolve('apps/desktop/scripts/build.mjs')],{timeout:30000,maxBuffer:1024*1024});
  for(const name of['main','preload','explorer-preload']){
    const code=await readFile(resolve(`apps/desktop/dist/${name}.cjs`),'utf8');
    expect(code).toMatch(/require\(["']electron["']\)/);expect(code).not.toContain('Downloading Electron binary');expect(code).not.toContain('node_modules/electron/index.js');
    if(name==='main')continue;
    const exposed:string[]=[];
    runInNewContext(code,{exports:{},module:{exports:{}},require:(id:string)=>{if(id==='electron')return{contextBridge:{exposeInMainWorld:(key:string)=>exposed.push(key)},ipcRenderer:{on(){},invoke(){},send(){}}};if(isBuiltin(id))return require(id);throw new Error('Unexpected preload dependency: '+id);},window:{postMessage(){}},location:{origin:'clt://app'}});
    expect(exposed).toContain(name==='preload'?'cltDesktop':'acquireVsCodeApi');
    if(name==='explorer-preload')expect(exposed).toContain('cltAgent');
  }
});
