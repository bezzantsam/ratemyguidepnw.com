export const sourceLimit=20*1024*1024;
const transferLimit=4*1024*1024;
const exportHint='This device couldn’t read that photo. Export it as JPEG from Photos and try again.';

export async function prepareUpload(file:File):Promise<Blob> {
  const prefix=new Uint8Array(await file.slice(0,32).arrayBuffer());
  const ascii=(start:number,end:number)=>String.fromCharCode(...prefix.slice(start,end));
  let type='';
  if(prefix[0]===255&&prefix[1]===216&&prefix[2]===255)type='image/jpeg';
  else if(prefix[0]===137&&ascii(1,4)==='PNG')type='image/png';
  else if(ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')type='image/webp';
  else if(ascii(4,8)==='ftyp'&&['heic','heix','heis','hevc','hevx','mif1','msf1'].includes(ascii(8,12)))type='image/heic';
  if(!type)throw Error(exportHint);
  const source=file.slice(0,file.size,type);
  if(type!=='image/heic'&&source.size<=1024*1024)return source;

  // Let the device apply its native HEIC decoder and EXIF orientation. Cap the
  // canvas before drawing. The server independently verifies and re-encodes it.
  const url=URL.createObjectURL(source);
  try {
    const img=new Image();
    img.src=url;
    try {await img.decode()}catch{
      if(type!=='image/heic'&&source.size<=transferLimit)return source;
      throw Error(exportHint);
    }
    if(!img.naturalWidth||!img.naturalHeight||img.naturalWidth*img.naturalHeight>50_000_000)
      throw Error('Choose a photo up to 50 megapixels, or export a smaller JPEG.');
    const scale=Math.min(1,1200/Math.max(img.naturalWidth,img.naturalHeight));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error(exportHint);
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    const result=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',0.82));
    if(!result||result.size>transferLimit)throw Error(exportHint);
    return type!=='image/heic'&&source.size<result.size?source:result;
  } finally {URL.revokeObjectURL(url)}
}
