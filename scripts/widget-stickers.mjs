import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { STICKERS } from '../frontend/assets/art.js';

const catalog = process.argv[2];
const info = { author: 'xcode', version: 1 };
await mkdir(catalog, { recursive: true });
await writeFile(join(catalog, 'Contents.json'), JSON.stringify({ info }));
for (const [key, art] of Object.entries(STICKERS)) {
  const dir = join(catalog, `sticker-${key}.imageset`);
  await mkdir(dir, { recursive: true });
  const paths = art.svg.replaceAll('stroke="rgba(255,255,255,.8)"', 'stroke="#fff" stroke-opacity=".8"');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"><g transform="rotate(${art.tilt} 12 12)" stroke-linecap="round" stroke-linejoin="round">${paths}</g></svg>`;
  await writeFile(join(dir, 'sticker.svg'), svg);
  await writeFile(join(dir, 'Contents.json'), JSON.stringify({
    images: [{ filename: 'sticker.svg', idiom: 'universal' }],
    properties: { 'template-rendering-intent': 'original' }, info,
  }));
}
