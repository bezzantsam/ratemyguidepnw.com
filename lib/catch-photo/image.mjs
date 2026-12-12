import sharp from 'sharp';

export const maxUploadBytes = 4 * 1024 * 1024;
export const maxPhotoBytes = 192 * 1024;
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const formats = {'image/jpeg':'jpeg', 'image/png':'png', 'image/webp':'webp'};

export function supportedType(type) {
  return Object.hasOwn(formats, type);
}

function formatOf(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.subarray(0, 8).equals(png)) return 'png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}

// Only raster decoders receive input. The original file and all its metadata
// stay in request memory. Sharp strips metadata by default when re-encoding.
export async function preparePublicPhoto(bytes, type) {
  if (!bytes.length || bytes.length > maxUploadBytes || !supportedType(type) || formatOf(bytes) !== formats[type])
    throw new Error('invalid_photo');
  const image = sharp(bytes, {limitInputPixels: 36_000_000, failOn:'warning'});
  const meta = await image.metadata();
  if (meta.format !== formats[type] || (meta.pages ?? 1) !== 1) throw new Error('invalid_photo');
  for (const width of [1200, 768]) {
    const output = await image.clone().rotate().resize({width, height:width, fit:'inside', withoutEnlargement:true})
      .flatten({background:'#fff'}).webp({quality:76, effort:3}).timeout({seconds:8}).toBuffer();
    if (output.length <= maxPhotoBytes) return output;
  }
  throw new Error('invalid_photo');
}

export {preparePublicPhoto as prepareCatchPhoto};

export async function readPhotoUpload(req) {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const parts = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return Buffer.concat(parts, size);
    size += value.length;
    if (size > maxUploadBytes) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
}
