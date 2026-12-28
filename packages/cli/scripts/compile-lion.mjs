import { readFileSync, writeFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import sharp from 'sharp';

const brand = new URL('../src/components/brand/', import.meta.url);
const svg = readFileSync(new URL('lion.svg', brand), 'utf8');
const palette = [...new Set(svg.match(/#[a-f0-9]{6}/g))].map((hex) =>
  [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16)),
);

function nearest(r, g, b) {
  let best = Number.POSITIVE_INFINITY;
  let color = 0;
  for (const [i, [red, green, blue]] of palette.entries()) {
    const distance = (red - r) ** 2 + (green - g) ** 2 + (blue - b) ** 2;
    if (distance < best) {
      best = distance;
      color = i;
    }
  }
  return color;
}

function runs(bits) {
  let line = '';
  let end = bits.length;
  while (end && !bits[end - 1]) end--;
  for (let x = 0; x < end; ) {
    let next = x + 1;
    while (next < end && bits[next] === bits[x]) next++;
    const glyph = String.fromCharCode(63 + bits[x]);
    const count = next - x;
    line += count > 3 ? `!${count}${glyph}` : glyph.repeat(count);
    x = next;
  }
  return line;
}

async function compile(width, height) {
  const pixels = await sharp(Buffer.from(svg))
    .resize(width, height, { fit: 'contain', background: '#00000000' })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const colors = palette
    .map((rgb, i) => `#${i};2;${rgb.map((c) => Math.round((c * 100) / 255)).join(';')}`)
    .join('');
  const bands = [];
  for (let y = 0; y < height; y += 6) {
    const planes = palette.map(() => new Uint8Array(width));
    for (let bit = 0; bit < 6 && y + bit < height; bit++) {
      for (let x = 0; x < width; x++) {
        const p = 4 * ((y + bit) * width + x);
        if (pixels[p + 3] < 128) continue;
        planes[nearest(pixels[p], pixels[p + 1], pixels[p + 2])][x] |= 1 << bit;
      }
    }
    bands.push(
      planes
        .map((plane, i) => {
          const data = runs(plane);
          return data ? `#${i}${data}` : '';
        })
        .filter(Boolean)
        .join('$'),
    );
  }
  const raster = `"1;1;${width};${height}${colors}${bands.join('-')}`;
  return deflateRawSync(raster, { level: 9 }).toString('base64');
}

const standard = await compile(280, 380);
const tall = await compile(370, 500);
writeFileSync(
  new URL('lion-data.ts', brand),
  `export const standard =\n  '${standard}';\nexport const tall =\n  '${tall}';\n`,
);
