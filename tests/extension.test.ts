import {mkdtemp,mkdir,writeFile,symlink,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {afterEach,describe,expect,it} from 'vitest';
import {confinedSourcePath,readEngineSession,validateBridgeRequest,validateRevealRequest} from '../apps/vscode-extension/src/security.js';
const roots:string[]=[];
const temp=async()=>{const root=await realpath(await mkdtemp(join(tmpdir(),'clt-extension-')));roots.push(root);return root;};
afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
describe('VS Code bridge scope',()=>{
  it('accepts bounded engine requests and rejects arbitrary commands/hosts/methods',()=>{
    expect(validateBridgeRequest({type:'clt.request',id:'request_1',method:'GET',path:'/v1/snapshot'}).path).toBe('/v1/snapshot');
    expect(validateBridgeRequest({type:'clt.request',id:'review_1',method:'GET',path:'/v1/evolutions/EVO-review/readiness'}).path).toBe('/v1/evolutions/EVO-review/readiness');
    expect(()=>validateBridgeRequest({type:'clt.request',id:'review_2',method:'GET',path:'/v1/evolutions/EVO-review/readiness/run'})).toThrow();
    expect(validateBridgeRequest({type:'clt.request',id:'request_2',method:'POST',path:'/v1/objects/propose',body:{expected_revision:0}}).method).toBe('POST');
    for(const path of ['https://evil.invalid/v1/snapshot','//evil.invalid/v1/snapshot','/v1/session','/v1/shutdown','/v1/../snapshot','/v1/%2e%2e/snapshot','/v1/snapshot#fragment','/v1/execute'])expect(()=>validateBridgeRequest({type:'clt.request',id:'x',method:'GET',path})).toThrow();
    expect(()=>validateBridgeRequest({type:'clt.request',id:'x',method:'DELETE',path:'/v1/objects/x'})).toThrow();
    expect(()=>validateBridgeRequest({type:'clt.request',id:'x',method:'GET',path:'/v1/snapshot',command:'shell'})).toThrow();
    expect(()=>validateBridgeRequest({type:'clt.request',id:'x',method:'POST',path:'/v1/verify',body:{oversized:'x'.repeat(2*1024*1024)}})).toThrow(/LARGE/);
  });
  it('checks source spans and prevents traversal, secrets and symlink escapes',async()=>{
    const root=await temp(),outside=await temp();
    await mkdir(join(root,'src'));await mkdir(join(root,'.clt'));await writeFile(join(root,'src','price.ts'),'export const price=1;');await writeFile(join(root,'.clt','secret.txt'),'secret');await writeFile(join(outside,'private.ts'),'private');
    expect(await confinedSourcePath(root,'src/price.ts')).toBe(join(root,'src','price.ts'));
    for(const path of ['../private.ts','/etc/passwd','.clt/secret.txt','.env','C:\\secret.txt','src/../src/price.ts'])await expect(confinedSourcePath(root,path)).rejects.toThrow();
    await symlink(join(outside,'private.ts'),join(root,'src','escape.ts'));
    await symlink(join(root,'.clt','secret.txt'),join(root,'src','hidden.ts'));
    await expect(confinedSourcePath(root,'src/escape.ts')).rejects.toThrow(/SCOPE/);
    await expect(confinedSourcePath(root,'src/hidden.ts')).rejects.toThrow(/SCOPE/);
    expect(validateRevealRequest({type:'clt.reveal-source',path:'src/price.ts'}).line).toBe(1);
    expect(()=>validateRevealRequest({type:'clt.reveal-source',path:'src/price.ts',line:0})).toThrow(/SPAN/);
  });
  it('reads only a bounded local loopback engine session for the exact project',async()=>{
    const root=await temp();expect(await readEngineSession(root)).toBeUndefined();
    await mkdir(join(root,'.clt','.local'),{recursive:true});
    const path=join(root,'.clt','.local','engine.json');
    const session={schema_version:'0.1',root,pid:123,address:'http://127.0.0.1:4321',token:'a'.repeat(64)};
    await writeFile(path,JSON.stringify(session));expect(await readEngineSession(root)).toEqual(session);
    await writeFile(path,JSON.stringify({...session,address:'http://example.org:4321'}));await expect(readEngineSession(root)).rejects.toThrow(/OUT_OF_SCOPE/);
    await writeFile(path,JSON.stringify({...session,root:'/different/project'}));await expect(readEngineSession(root)).rejects.toThrow(/INVALID/);
    await rm(path);const outside=await temp();await writeFile(join(outside,'session.json'),JSON.stringify(session));await symlink(join(outside,'session.json'),path);await expect(readEngineSession(root)).rejects.toThrow(/SYMLINK/);
  });
});
