import{mkdir,writeFile}from'node:fs/promises';import{dirname,join,resolve}from'node:path';import{fileURLToPath}from'node:url';
import{loadBrandImage,appIcon,trayIcon}from'../../../scripts/brand-images.mjs';
const assets=resolve(dirname(fileURLToPath(import.meta.url)),'../assets');await mkdir(assets,{recursive:true});const source=await loadBrandImage();
await writeFile(join(assets,'clt.png'),appIcon(source,512));await writeFile(join(assets,'clt-tray.png'),trayIcon(source));
const chunks=[['icp4',16],['icp5',32],['icp6',64],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]].map(([type,size])=>{const bytes=appIcon(source,size),h=Buffer.alloc(8);h.write(type);h.writeUInt32BE(bytes.length+8,4);return Buffer.concat([h,bytes]);});
const h=Buffer.alloc(8);h.write('icns');h.writeUInt32BE(8+chunks.reduce((n,b)=>n+b.length,0),4);await writeFile(join(assets,'clt.icns'),Buffer.concat([h,...chunks]));
const image=appIcon(source,256),ico=Buffer.alloc(22);ico.writeUInt16LE(1,2);ico.writeUInt16LE(1,4);ico.writeUInt16LE(1,10);ico.writeUInt16LE(32,12);ico.writeUInt32LE(image.length,14);ico.writeUInt32LE(22,18);await writeFile(join(assets,'clt.ico'),Buffer.concat([ico,image]));
console.log('Built platform icon formats from the supplied left-hand symbol.');
