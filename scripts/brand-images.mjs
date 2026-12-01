// Deterministic crop and platform icon conversion; no artwork is redrawn.
import{readFile}from'node:fs/promises';import{inflateSync,deflateSync}from'node:zlib';
export const symbolCrop={left:96,top:165,width:806,height:410};
const crc32=b=>{let c=0xffffffff;for(const v of b){c^=v;for(let n=0;n<8;n++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
function chunk(type,b){const t=Buffer.from(type),h=Buffer.alloc(4),c=Buffer.alloc(4);h.writeUInt32BE(b.length);c.writeUInt32BE(crc32(Buffer.concat([t,b])));return Buffer.concat([h,t,b,c]);}
export function png(width,height,rgba){const raw=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)rgba.copy(raw,y*(width*4+1)+1,y*width*4,(y+1)*width*4);const h=Buffer.alloc(13);h.writeUInt32BE(width);h.writeUInt32BE(height,4);h[8]=8;h[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',h),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);}
export async function loadBrandImage(){
  const bytes=await readFile(new URL('../assets/branding/clt-logo-original.png',import.meta.url));if(!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw new Error('Brand source must be PNG');
  let width,height,channels;const data=[];
  for(let o=8;o<bytes.length;){const size=bytes.readUInt32BE(o),type=bytes.toString('ascii',o+4,o+8),v=bytes.subarray(o+8,o+8+size);if(crc32(bytes.subarray(o+4,o+8+size))!==bytes.readUInt32BE(o+8+size))throw new Error('Brand PNG checksum mismatch');if(type==='IHDR'){width=v.readUInt32BE(0);height=v.readUInt32BE(4);channels=v[9]===2?3:v[9]===6?4:0;if(v[8]!==8||!channels||v[12]!==0||width*height>20000000)throw new Error('Expected 8-bit RGB/RGBA non-interlaced PNG');}if(type==='IDAT')data.push(v);o+=size+12;}
  const stride=width*channels,raw=inflateSync(Buffer.concat(data),{maxOutputLength:(stride+1)*height});if(raw.length!==(stride+1)*height)throw new Error('Invalid PNG dimensions');
  const pixels=Buffer.alloc(stride*height),rgba=Buffer.alloc(width*height*4),paeth=(a,b,c)=>{const p=a+b-c,x=Math.abs(p-a),y=Math.abs(p-b),z=Math.abs(p-c);return x<=y&&x<=z?a:y<=z?b:c;};
  for(let y=0;y<height;y++){const f=raw[y*(stride+1)];if(f>4)throw new Error('Invalid PNG filter');for(let x=0;x<stride;x++){const a=x>=channels?pixels[y*stride+x-channels]:0,b=y?pixels[(y-1)*stride+x]:0,c=y&&x>=channels?pixels[(y-1)*stride+x-channels]:0;pixels[y*stride+x]=(raw[y*(stride+1)+1+x]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][f])&255;}}
  for(let p=0;p<width*height;p++){rgba[p*4]=pixels[p*channels];rgba[p*4+1]=pixels[p*channels+1];rgba[p*4+2]=pixels[p*channels+2];rgba[p*4+3]=channels===4?pixels[p*channels+3]:255;}
  if(symbolCrop.left+symbolCrop.width>width||symbolCrop.top+symbolCrop.height>height)throw new Error('Crop exceeds the logo');return{width,height,rgba};
}
function sample(im,x,y,c){const x0=Math.max(0,Math.min(im.width-1,Math.floor(x))),y0=Math.max(0,Math.min(im.height-1,Math.floor(y))),x1=Math.min(im.width-1,x0+1),y1=Math.min(im.height-1,y0+1),fx=x-Math.floor(x),fy=y-Math.floor(y),at=(xx,yy)=>im.rgba[(yy*im.width+xx)*4+c];return Math.round((at(x0,y0)*(1-fx)+at(x1,y0)*fx)*(1-fy)+(at(x0,y1)*(1-fx)+at(x1,y1)*fx)*fy);}
export function symbolPng(im){const c=symbolCrop,b=Buffer.alloc(c.width*c.height*4);for(let y=0;y<c.height;y++)im.rgba.copy(b,y*c.width*4,((c.top+y)*im.width+c.left)*4,((c.top+y)*im.width+c.left+c.width)*4);return png(c.width,c.height,b);}
export function appIcon(im,size){
  const b=Buffer.alloc(size*size*4),c=symbolCrop,inset=size/16,r=size*.18,w=size*.78,h=w*c.height/c.width,dx=(size-w)/2,dy=(size-h)/2;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){const i=(y*size+x)*4;let covered=0;for(const sy of[.25,.75])for(const sx of[.25,.75]){const qx=Math.max(inset+r-x-sx,0,x+sx-(size-inset-r)),qy=Math.max(inset+r-y-sy,0,y+sy-(size-inset-r));if(qx*qx+qy*qy<=r*r)covered++;}b[i]=b[i+1]=b[i+2]=255;b[i+3]=Math.round(covered*255/4);if(x+.5>=dx&&x+.5<dx+w&&y+.5>=dy&&y+.5<dy+h){const px=c.left+(x+.5-dx)*c.width/w-.5,py=c.top+(y+.5-dy)*c.height/h-.5;for(let k=0;k<3;k++)b[i+k]=sample(im,px,py,k);}}
  return png(size,size,b);
}
export function trayIcon(im){const width=64,height=Math.round(width*symbolCrop.height/symbolCrop.width),b=Buffer.alloc(width*height*4),c=symbolCrop;for(let y=0;y<height;y++)for(let x=0;x<width;x++){const px=c.left+(x+.5)*c.width/width-.5,py=c.top+(y+.5)*c.height/height-.5,d=255-Math.min(...[0,1,2].map(k=>sample(im,px,py,k)));b[(y*width+x)*4+3]=d<20?0:Math.min(255,Math.round((d-20)*255/160));}return png(width,height,b);}
