const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

async function generate() {
  const sourceImage = path.resolve(__dirname, '../favicon.ico');
  if (!fs.existsSync(sourceImage)) {
    throw new Error('Source image not found: ' + sourceImage);
  }

  const buildResourcesDir = path.resolve(__dirname, '../build-resources');
  const publicDir = path.resolve(__dirname, '../public');
  const distDir = path.resolve(__dirname, '../dist');

  for (const dir of [buildResourcesDir, publicDir, distDir]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  // 1. Generate 512x512 Master PNG
  const masterPng = await sharp(sourceImage)
    .resize(512, 512, { fit: 'contain' })
    .png()
    .toBuffer();

  fs.writeFileSync(path.join(buildResourcesDir, 'icon.png'), masterPng);
  fs.writeFileSync(path.join(publicDir, 'icon.png'), masterPng);
  fs.writeFileSync(path.join(distDir, 'icon.png'), masterPng);
  console.log('Generated master PNG (512x512)');

  // 2. Generate Multi-size Windows ICO (16, 32, 48, 64, 128, 256)
  const sizes = [16, 32, 48, 64, 128, 256];
  const pngBuffers = [];
  for (const s of sizes) {
    const buf = await sharp(sourceImage)
      .resize(s, s, { fit: 'contain' })
      .png()
      .toBuffer();
    pngBuffers.push({ size: s, buffer: buf });
  }

  const count = pngBuffers.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type (1 = icon)
  header.writeUInt16LE(count, 4); // number of images

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const item of pngBuffers) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(item.size === 256 ? 0 : item.size, 0); // width (0 = 256)
    entry.writeUInt8(item.size === 256 ? 0 : item.size, 1); // height (0 = 256)
    entry.writeUInt8(0, 2); // color count
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(item.buffer.length, 8); // image byte size
    entry.writeUInt32LE(offset, 12); // image offset
    dirEntries.push(entry);
    offset += item.buffer.length;
  }

  const finalIco = Buffer.concat([header, ...dirEntries, ...pngBuffers.map((p) => p.buffer)]);

  fs.writeFileSync(path.join(buildResourcesDir, 'icon.ico'), finalIco);
  fs.writeFileSync(path.join(publicDir, 'icon.ico'), finalIco);
  fs.writeFileSync(path.join(distDir, 'icon.ico'), finalIco);
  console.log('Generated multi-size Windows ICO (' + finalIco.length + ' bytes)');
}

generate().catch((err) => {
  console.error(err);
  process.exit(1);
});
