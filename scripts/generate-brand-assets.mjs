// Regenerates all app/web icons from /brand. Run after replacing the logo: pnpm brand:icons
import { copyFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const brandDir = path.join(root, 'brand');
const iconSvg = await readFile(path.join(brandDir, 'logo-icon.svg'));
const mobileAssets = path.join(root, 'apps/mobile/assets');
const webApp = path.join(root, 'apps/web/src/app');
const webPublic = path.join(root, 'apps/web/public');

const NAVY = '#0B1F3A';
const LIME = '#B6F23A';
const WHITE = '#FFFFFF';
// Green channel separates lime lines (242) from the navy tile (31); used to cut out the court lines.
const NAVY_G = 31;
const LIME_G = 242;
const CANVAS = 1024;
const ADAPTIVE_SAFE_ZONE = Math.round(CANVAS * 0.66);

const render = (size) =>
  sharp(iconSvg, { density: Math.ceil((72 * size) / 512) })
    .resize(size, size)
    .png();

const blank = (size, background) =>
  sharp({ create: { width: size, height: size, channels: 4, background } });

const centered = async (input) =>
  blank(CANVAS, { r: 0, g: 0, b: 0, alpha: 0 })
    .composite([{ input, gravity: 'center' }])
    .png();

async function courtLines(size, color) {
  const scale = 255 / (LIME_G - NAVY_G);
  const alpha = await render(size)
    .extractChannel('green')
    .linear(scale, -NAVY_G * scale)
    .raw()
    .toBuffer();
  return sharp({ create: { width: size, height: size, channels: 3, background: color } })
    .joinChannel(alpha, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toBuffer();
}

const outputs = [
  ['icon.png', render(CANVAS).flatten({ background: NAVY })],
  ['android-icon-background.png', blank(CANVAS, NAVY).png()],
  ['android-icon-foreground.png', centered(await render(ADAPTIVE_SAFE_ZONE).toBuffer())],
  ['android-icon-monochrome.png', centered(await courtLines(ADAPTIVE_SAFE_ZONE, WHITE))],
  ['splash-icon.png', centered(await courtLines(CANVAS, LIME))],
  ['favicon.png', render(48)],
];

for (const [name, image] of outputs) {
  await (await image).toFile(path.join(mobileAssets, name));
  console.log(`apps/mobile/assets/${name}`);
}

await render(180).flatten({ background: NAVY }).toFile(path.join(webApp, 'apple-icon.png'));
await copyFile(path.join(brandDir, 'logo-icon.svg'), path.join(webApp, 'icon.svg'));
console.log('apps/web/src/app/apple-icon.png\napps/web/src/app/icon.svg');

// PWA icons: "any" keeps the rounded tile; "maskable" is full-bleed so launchers can crop it.
const pwaIcons = [
  ['icon-192.png', render(192)],
  ['icon-512.png', render(512)],
  ['icon-maskable-512.png', render(512).flatten({ background: NAVY })],
];
for (const [name, image] of pwaIcons) {
  await image.toFile(path.join(webPublic, name));
  console.log(`apps/web/public/${name}`);
}

for (const name of ['logo.svg', 'logo-icon.svg']) {
  await copyFile(path.join(brandDir, name), path.join(webPublic, name));
  console.log(`apps/web/public/${name}`);
}
