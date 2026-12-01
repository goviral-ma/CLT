import {readFile,writeFile,mkdir,rm,cp,chmod,access,readdir}from'node:fs/promises';
import{dirname,join,resolve}from'node:path';
import{fileURLToPath}from'node:url';
import{createHash}from'node:crypto';
import{execFileSync}from'node:child_process';
import{parse,stringify}from'yaml';
import extractZip from'extract-zip';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'../..');
const source=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const pins=JSON.parse(await readFile(join(app,'runtime-pins.json'),'utf8'));
const platform=process.env.CLT_TARGET_PLATFORM??process.platform,arch=process.env.CLT_TARGET_ARCH??process.arch;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const expected=pins.sha256[`${platform}-${arch}`];if(!expected)throw new Error('Unsupported bundled runtime target');
const nodePlatform=platform==='win32'?'win':platform;
const stem=`node-${pins.version}-${nodePlatform}-${arch}`,archive=stem+(platform==='win32'?'.zip':'.tar.gz');
const cache=join(root,'.cache','node');await mkdir(cache,{recursive:true});const download=join(cache,archive);
let bytes=await readFile(download).catch(()=>null);
if(!bytes||sha(bytes)!==expected){const response=await fetch(`https://nodejs.org/dist/${pins.version}/${archive}`,{signal:AbortSignal.timeout(120000)});if(!response.ok)throw new Error(`Node runtime download failed (${response.status})`);bytes=Buffer.from(await response.arrayBuffer());if(sha(bytes)!==expected)throw new Error('Official pinned Node archive checksum mismatch');await writeFile(download,bytes);}
const directory=join(app,'runtime'),fingerprint=sha(await readFile(join(root,'dist/cli/index.js')));
// Explorer-only or notice changes must refresh the standalone runtime too.
async function assetHashes(directory,prefix=''){
  const files=[];
  for(const entry of (await readdir(directory,{withFileTypes:true})).sort((a,b)=>a.name.localeCompare(b.name))){
    if(entry.name.endsWith('.map'))continue;
    const relative=prefix+entry.name,path=join(directory,entry.name);
    if(entry.isDirectory())files.push(...await assetHashes(path,relative+'/'));
    else if(entry.isFile())files.push([relative,sha(await readFile(path))]);
    else throw new Error('Unexpected symbolic link in bundled Explorer assets');
  }
  return files;
}
const assetFingerprint=sha(JSON.stringify([await assetHashes(join(root,'apps/explorer/dist')),await Promise.all(['LICENSE','NOTICE','SECURITY.md'].map(async name=>[name,sha(await readFile(join(root,name)))]))]));
const previous=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8').catch(()=> '{}'));
const lockBytes=await readFile(join(root,'pnpm-lock.yaml'),'utf8');
if(previous.entry_sha256===fingerprint&&previous.source_assets_sha256===assetFingerprint&&previous.engine_version===source.version&&previous.node_version===pins.version&&previous.platform===platform&&previous.arch===arch&&previous.source_lock_sha256===sha(lockBytes)&&await access(join(directory,previous.node_executable??'missing')).then(()=>true).catch(()=>false)){
  console.log('Bundled desktop runtime is current.');process.exit(0);
}
await rm(directory,{recursive:true,force:true});await mkdir(directory,{recursive:true});
const unpack=join(directory,'.node-unpack');await mkdir(unpack);
if(platform==='win32')await extractZip(download,{dir:unpack});else execFileSync('tar',['-xzf',download,'-C',unpack]);
const nodeDir=join(directory,'node');await mkdir(nodeDir);
const nodeExecutable=platform==='win32'?'node/node.exe':'node/bin/node';
await mkdir(dirname(join(directory,nodeExecutable)),{recursive:true});
await cp(join(unpack,stem,platform==='win32'?'node.exe':'bin/node'),join(directory,nodeExecutable));
if(platform!=='win32')await chmod(join(directory,nodeExecutable),0o755);
await cp(join(unpack,stem,'LICENSE'),join(nodeDir,'LICENSE'));await rm(unpack,{recursive:true,force:true});
const engine=join(directory,'engine');await mkdir(join(engine,'cli'),{recursive:true});
await cp(join(root,'dist/cli/index.js'),join(engine,'cli/index.js'));await cp(join(root,'apps/explorer/dist'),join(engine,'explorer/dist'),{recursive:true,filter:p=>!p.endsWith('.map')});
for(const name of ['LICENSE','NOTICE','SECURITY.md'])await cp(join(root,name),join(engine,name));
const runtime=['@fastify/static','@fastify/websocket','@modelcontextprotocol/sdk','chokidar','fastify','typescript','yaml','z3-solver','zod','zod-to-json-schema','@iarna/toml','jsonc-parser'];
const dependencies=Object.fromEntries(runtime.map(name=>[name,source.dependencies[name]]));
await writeFile(join(engine,'package.json'),JSON.stringify({name:'clt-bundled-engine',version:source.version,private:true,type:'module',license:'Apache-2.0',dependencies},null,2)+'\n');
const lock=parse(lockBytes),importer=lock.importers['.'];lock.importers={'.':{dependencies:Object.fromEntries(runtime.map(name=>[name,importer.dependencies[name]]))}};await writeFile(join(engine,'pnpm-lock.yaml'),stringify(lock));
const pnpm=process.platform==='win32'?'pnpm.cmd':'pnpm';
execFileSync(pnpm,['install','--prod','--frozen-lockfile','--ignore-scripts','--ignore-workspace','--store-dir',join(root,'.pnpm-store')],{cwd:engine,stdio:'inherit',env:{...process.env,CI:'true'}});
await writeFile(join(directory,'manifest.json'),JSON.stringify({schema_version:'0.1',node_version:pins.version,platform,arch,engine_version:source.version,node_executable:nodeExecutable,engine_entry:'engine/cli/index.js',entry_sha256:fingerprint,node_sha256:sha(await readFile(join(directory,nodeExecutable))),dependency_lock_sha256:sha(stringify(lock)),source_lock_sha256:sha(lockBytes),source_archive_sha256:expected,source_assets_sha256:assetFingerprint},null,2)+'\n');
if(platform===process.platform&&arch===process.arch)execFileSync(join(directory,nodeExecutable),[join(engine,'cli/index.js'),'--help'],{stdio:'ignore'});
console.log(`Prepared ${pins.version} and the locked CLT engine for ${platform}/${arch}. No npm publication or system runtime installation.`);
