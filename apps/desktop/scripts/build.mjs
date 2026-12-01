import{build}from'tsup';
import{build as viteBuild}from'vite';
import{cp,readFile,writeFile,mkdir,rm}from'node:fs/promises';
import{resolve,dirname}from'node:path';
import{fileURLToPath}from'node:url';
import{execFileSync}from'node:child_process';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'..'),root=resolve(app,'../..');
execFileSync(process.execPath,[resolve(root,'scripts/prepare-brand-assets.mjs')],{stdio:'inherit'});
await rm(resolve(app,'dist'),{recursive:true,force:true});
await build({config:false,entry:{main:resolve(app,'src/main.ts'),preload:resolve(app,'src/preload.ts'),'explorer-preload':resolve(app,'src/explorer-preload.ts')},outDir:resolve(app,'dist'),outExtension:()=>({js:'.cjs'}),format:['cjs'],platform:'node',target:'node24',external:['electron'],noExternal:[/^(?!electron(?:\/|$))/],removeNodeProtocol:false,bundle:true,splitting:false,sourcemap:true,clean:false,tsconfig:resolve(root,'tsconfig.json')});
for(const entry of ['main','preload','explorer-preload']){
  const bytes=await readFile(resolve(app,`dist/${entry}.cjs`),'utf8');
  if(!/require\(["']electron["']\)/.test(bytes)||/Downloading Electron binary|node_modules\/electron\/index\.js|function downloadElectron/.test(bytes))throw new Error(`UNSAFE_ELECTRON_BUNDLE: ${entry} must import Electron's native runtime, never its npm installer`);
}
await viteBuild({configFile:resolve(app,'vite.config.ts')});
await cp(resolve(root,'apps/explorer/dist'),resolve(app,'dist/explorer'),{recursive:true,filter:p=>!p.endsWith('.map')});
for(const name of ['LICENSE','NOTICE'])await cp(resolve(root,name),resolve(app,name));
execFileSync(process.execPath,[resolve(root,'scripts/generate-desktop-notices.mjs')],{stdio:'inherit'});
execFileSync(process.execPath,[resolve(app,'scripts/icons.mjs')],{stdio:'inherit'});
console.log('Built the desktop shell, secure preloads and shared Explorer.');
