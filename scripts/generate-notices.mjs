import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const metadata=async(name)=>{const dir=await realpath(join(root,'node_modules',name));return {dir,...JSON.parse(await readFile(join(dir,'package.json'),'utf8'))};};
const inventory=[];
for(const name of Object.keys(pkg.dependencies).sort()){const p=await metadata(name);inventory.push(`| ${name} | ${p.version} | ${p.license??'See package license'} |`);}
await writeFile(join(root,'docs/THIRD_PARTY.md'),`# Third-party dependency inventory\n\nDirect runtime dependency license metadata from the installed, pinned package manifests. Transitive dependencies retain their own license files. CLT source is licensed under Apache-2.0. Dependency licenses and notices remain unchanged.\n\n| Package | Version | Declared license |\n| --- | --- | --- |\n${inventory.join('\n')}\n\nFrontend license texts are included with the built Explorer and VSIX in THIRD_PARTY_NOTICES.txt. Runtime packages are installed with their own notices.\n`);
const bundled=[];
for(const name of ['react','react-dom','lucide-react','yaml']){const p=await metadata(name);bundled.push(`${name} ${p.version}\n${await readFile(join(p.dir,'LICENSE'),'utf8')}`);}
const dom=await metadata('react-dom');const require=createRequire(join(dom.dir,'package.json'));let scheduler=dirname(require.resolve('scheduler'));
while(JSON.parse(await readFile(join(scheduler,'package.json'),'utf8').catch(()=>'{"name":""}')).name!=='scheduler'){const parent=dirname(scheduler);if(parent===scheduler)throw new Error('Scheduler package metadata not found');scheduler=parent;}
const schedulerPkg=JSON.parse(await readFile(join(scheduler,'package.json'),'utf8'));bundled.push(`scheduler ${schedulerPkg.version}\n${await readFile(join(scheduler,'LICENSE'),'utf8')}`);
const notices=`Third-party notices for the bundled CLT Explorer\n\n${bundled.join('\n\n========================================\n\n')}`;
await mkdir(join(root,'apps/explorer/public'),{recursive:true});
await writeFile(join(root,'apps/explorer/public/THIRD_PARTY_NOTICES.txt'),notices);
await writeFile(join(root,'apps/vscode-extension/THIRD_PARTY_NOTICES.txt'),notices);
console.log('Generated dependency inventory and bundled frontend license notices.');
