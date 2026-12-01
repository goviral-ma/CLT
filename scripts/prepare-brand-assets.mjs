import{mkdir,writeFile}from'node:fs/promises';import{loadBrandImage,appIcon,symbolPng}from'./brand-images.mjs';
const destination=new URL('../assets/branding/generated/',import.meta.url);await mkdir(destination,{recursive:true});const source=await loadBrandImage();
await writeFile(new URL('clt-symbol.png',destination),symbolPng(source));await writeFile(new URL('clt-app-icon.png',destination),appIcon(source,1024));await writeFile(new URL('clt-favicon.png',destination),appIcon(source,64));
console.log('Prepared brand assets from the supplied logo and exact left-symbol crop.');
