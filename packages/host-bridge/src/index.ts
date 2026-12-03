import { realpath, stat, readFile, lstat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export interface BridgeRequest { type:'clt.request';id:string;method:'GET'|'POST';path:string;body?:unknown }
export interface RevealRequest { type:'clt.reveal-source';path:string;line:number }
export interface EngineSession { schema_version:'0.1';root:string;pid:number;address:string;token:string }

function record(value:unknown):Record<string,unknown> {
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('INVALID_MESSAGE');
  return value as Record<string,unknown>;
}
export function validateBridgeRequest(value:unknown):BridgeRequest {
  const input=record(value);
  if(Object.keys(input).some(key=>!['type','id','method','path','body'].includes(key)))throw new Error('INVALID_MESSAGE_FIELD');
  if(input.type!=='clt.request'||typeof input.id!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(input.id))throw new Error('INVALID_MESSAGE_ID');
  if(input.method!=='GET'&&input.method!=='POST')throw new Error('INVALID_METHOD');
  if(typeof input.path!=='string'||input.path.length>16000||!input.path.startsWith('/v1/')||/[\\\u0000-\u001f]/.test(input.path)||input.path.includes('#'))throw new Error('INVALID_ROUTE');
  const rawPath=input.path.split('?')[0]!;
  const decoded=decodeURIComponent(rawPath);
  if(decoded.split('/').some(segment=>segment==='.'||segment==='..')||decoded.includes('\\'))throw new Error('INVALID_ROUTE');
  const url=new URL(input.path,'http://clt.invalid');
  if(url.origin!=='http://clt.invalid'||url.pathname!==rawPath)throw new Error('INVALID_ROUTE');
  const get=/^\/v1\/(?:health|diagnostics\/summary|projects|implementation-profiles|snapshot|dna|objects(?:\/[A-Za-z0-9._:%-]+)?|search|context|graph|evolutions(?:\/[A-Za-z0-9._:%-]+(?:\/(?:diff|readiness))?)?|activity|evidence\/[A-Za-z0-9._:%-]+(?:\/artifacts)?|code\/diff)$/;
  const post=/^\/v1\/(?:implementation-check|scan|rebuild-index|impact|problems|rules\/capture|objects\/propose|evolutions|verify|evolutions\/[A-Za-z0-9._:%-]+\/(?:verify|finalize|rollback-preview))$/;
  if(!(input.method==='GET'?get:post).test(url.pathname))throw new Error('ROUTE_NOT_ALLOWED');
  if(input.method==='GET'&&input.body!==undefined)throw new Error('GET_BODY_NOT_ALLOWED');
  if(input.body!==undefined&&Buffer.byteLength(JSON.stringify(input.body),'utf8')>2*1024*1024)throw new Error('MESSAGE_TOO_LARGE');
  return {type:'clt.request',id:input.id,method:input.method,path:input.path,...(input.body!==undefined?{body:input.body}:{})};
}
export function validateRevealRequest(value:unknown):RevealRequest {
  const input=record(value);
  if(Object.keys(input).some(key=>!['type','path','line'].includes(key))||input.type!=='clt.reveal-source'||typeof input.path!=='string'||input.path.length>4096)throw new Error('INVALID_REVEAL');
  const line=input.line??1;
  if(!Number.isSafeInteger(line)||Number(line)<1||Number(line)>1_000_000)throw new Error('INVALID_SOURCE_SPAN');
  return {type:'clt.reveal-source',path:input.path,line:Number(line)};
}
export async function confinedSourcePath(root:string,path:string):Promise<string> {
  if(!path||isAbsolute(path)||/^[A-Za-z]:/.test(path)||/[\\\u0000-\u001f]/.test(path)||path.split('/').some(part=>part==='..'||part==='.'||['.git','.clt','node_modules'].includes(part)||/^\.env(?:\.|$)/.test(part)))throw new Error('SOURCE_OUT_OF_SCOPE');
  const canonicalRoot=await realpath(root);
  const target=await realpath(resolve(canonicalRoot,path));
  const rel=relative(canonicalRoot,target);
  if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw new Error('SOURCE_OUT_OF_SCOPE');
  if(rel.split(sep).some(part=>['.git','.clt','node_modules'].includes(part)||/^\.env(?:\.|$)/.test(part)))throw new Error('SOURCE_OUT_OF_SCOPE');
  if(!(await stat(target)).isFile())throw new Error('SOURCE_NOT_A_FILE');
  return target;
}
/** Session files are local credentials, never passed into the webview or an external URL. */
export async function readEngineSession(root:string):Promise<EngineSession|undefined> {
  const canonicalRoot=await realpath(root);
  const path=resolve(canonicalRoot,'.clt/.local/engine.json');
  let current=canonicalRoot;
  for(const part of ['.clt','.local','engine.json']) {
    current=resolve(current,part);
    const info=await lstat(current).catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return null;throw error;});
    if(!info)return undefined;
    if(info.isSymbolicLink())throw new Error('SESSION_SYMLINK_REJECTED');
    if(part==='engine.json'&&info.size>16*1024)throw new Error('SESSION_TOO_LARGE');
  }
  const input=record(JSON.parse(await readFile(path,'utf8')));
  if(input.schema_version!=='0.1'||input.root!==canonicalRoot||!Number.isSafeInteger(input.pid)||Number(input.pid)<=0||typeof input.address!=='string'||typeof input.token!=='string'||! /^[a-f0-9]{64}$/.test(input.token))throw new Error('INVALID_ENGINE_SESSION');
  const address=new URL(input.address);
  if(address.protocol!=='http:'||address.hostname!=='127.0.0.1'||!address.port||address.username||address.password||address.search||address.hash||(address.pathname!==''&&address.pathname!=='/'))throw new Error('ENGINE_ADDRESS_OUT_OF_SCOPE');
  return input as unknown as EngineSession;
}
