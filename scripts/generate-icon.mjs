import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = path.join(root, 'build', 'icon.svg');
const pngPath = path.join(root, 'build', 'icon.png');
const icoPath = path.join(root, 'build', 'icon.ico');
const svg = readFileSync(svgPath);
const sizes = [16, 32, 48, 256];

function renderPng(size) {
  return Buffer.from(
    new Resvg(svg, {
      fitTo: { mode: 'width', value: size },
    })
      .render()
      .asPng(),
  );
}

function packIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length + images.length * 16;
  const entries = images.map((image) => {
    const entry = Buffer.alloc(16);
    const dimension = image.size >= 256 ? 0 : image.size;
    entry.writeUInt8(dimension, 0);
    entry.writeUInt8(dimension, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(image.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += image.data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

const images = sizes.map((size) => ({ size, data: renderPng(size) }));
const png256 = images.find((image) => image.size === 256);
if (!png256) {
  throw new Error('The 256px icon render is missing.');
}

writeFileSync(pngPath, png256.data);
writeFileSync(icoPath, packIco(images));
console.log(`Wrote ${pngPath} (${png256.data.length} bytes)`);
console.log(`Wrote ${icoPath} (${images.map((image) => image.size).join(', ')})`);
