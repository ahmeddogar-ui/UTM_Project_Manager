// One-off icon generator for Web Push / PWA manifest icons.
// Run with: node scripts/generate-push-icons.mjs
// Regenerate whenever the source logo changes.
import sharp from 'sharp';
import { mkdir } from 'node:fs/promises';

const SOURCE = "public/UTM_Students'_Union_logo.png";
const OUT_DIR = 'public/icons';
const SIZES = [192, 512];

await mkdir(OUT_DIR, { recursive: true });

for (const size of SIZES) {
  const inner = Math.round(size * 0.82);
  const logo = await sharp(SOURCE)
    .resize(inner, inner, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .toBuffer();

  await sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .composite([{ input: logo, gravity: 'center' }])
    .png()
    .toFile(`${OUT_DIR}/icon-${size}.png`);

  console.log(`wrote ${OUT_DIR}/icon-${size}.png`);
}
