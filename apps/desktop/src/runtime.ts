import { access, chmod, cp, lstat, mkdir, readFile, realpath, rename, rm, writeFile, open } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { join, resolve, relative, isAbsolute, sep } from 'node:path';

export interface RuntimeManifest {schema_version:'0.1';node_version:string;platform:string;arch:string;engine_version:string;node_executable:string;engine_entry:string;entry_sha256:string;node_sha256:string;dependency_lock_sha256:string}
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
export async function privateDirectory(path:string) {
  await mkdir(path,{recursive:true,mode:0o700});
  if((await lstat(path)).isSymbolicLink())throw new Error('APP_DATA_SYMLINK: select an ordinary application data directory');
  return realpath(path);
}
export async function atomicPrivateJson(path:string,value:unknown){
  if((await lstat(path).catch(()=>null))?.isSymbolicLink())throw new Error('SETTINGS_SYMLINK_REJECTED');
  const temporary=path+'.tmp-'+randomUUID();const fd=await open(temporary,'wx',0o600);
  try{await fd.writeFile(JSON.stringify(value,null,2)+'\n');await fd.sync();}finally{await fd.close();}
  try{if((await lstat(path).catch(()=>null))?.isSymbolicLink())throw new Error('SETTINGS_SYMLINK_REJECTED');await rename(temporary,path);}finally{await rm(temporary,{force:true}).catch(()=>{});}
}
export class RuntimeManager {
  manifest?:RuntimeManifest;directory='';
  constructor(readonly source:string,readonly dataDir:string,readonly platform=process.platform,readonly arch=process.arch){}
  private scoped(base:string,path:string){const target=resolve(base,path),rel=relative(base,target);if(!rel||rel==='..'||rel.startsWith('..'+sep)||isAbsolute(rel))throw new Error('INVALID_RUNTIME_PATH');return target;}
  async deploy(){
    const manifest=JSON.parse(await readFile(join(this.source,'manifest.json'),'utf8')) as RuntimeManifest;
    if(manifest.schema_version!=='0.1'||!/^v\d+\.\d+\.\d+$/.test(manifest.node_version)||manifest.platform!==this.platform||manifest.arch!==this.arch||! /^[a-f0-9]{64}$/.test(manifest.entry_sha256)||! /^[a-f0-9]{64}$/.test(manifest.node_sha256)||! /^[a-f0-9]{64}$/.test(manifest.dependency_lock_sha256))throw new Error('RUNTIME_INCOMPATIBLE: rebuild the bundled runtime for this operating system and architecture');
    const key=sha(JSON.stringify(manifest)).slice(0,24);const parent=await privateDirectory(join(this.dataDir,'runtimes'));const destination=join(parent,key);
    if((await lstat(destination).catch(()=>null))?.isSymbolicLink())throw new Error('RUNTIME_SYMLINK_REJECTED');
    if(!(await access(join(destination,'ready.json')).then(()=>true).catch(()=>false))){
      const temporary=join(parent,'.prepare-'+randomUUID());
      try{await cp(this.source,temporary,{recursive:true,dereference:false,verbatimSymlinks:true});await this.validate(temporary,manifest);if(process.platform!=='win32')await chmod(this.scoped(temporary,manifest.node_executable),0o755);await atomicPrivateJson(join(temporary,'ready.json'),{manifest_hash:sha(JSON.stringify(manifest))});await rename(temporary,destination);}finally{await rm(temporary,{recursive:true,force:true}).catch(()=>{});}
    }
    await this.validate(destination,manifest);this.manifest=manifest;this.directory=destination;return this;
  }
  private async validate(directory:string,manifest:RuntimeManifest){
    for(const [path,hash]of [[manifest.node_executable,manifest.node_sha256],[manifest.engine_entry,manifest.entry_sha256]] as const){const file=this.scoped(directory,path);let cursor=directory;for(const part of relative(directory,file).split(sep)){cursor=join(cursor,part);if((await lstat(cursor)).isSymbolicLink())throw new Error('RUNTIME_SYMLINK_REJECTED');}if(sha(await readFile(file))!==hash)throw new Error('RUNTIME_CHECKSUM_MISMATCH');}
  }
  get command(){if(!this.manifest)throw new Error('RUNTIME_NOT_READY');return this.scoped(this.directory,this.manifest.node_executable);}
  get entry(){if(!this.manifest)throw new Error('RUNTIME_NOT_READY');return this.scoped(this.directory,this.manifest.engine_entry);}
  get server(){return {command:this.command,argsPrefix:[this.entry]};}
}
