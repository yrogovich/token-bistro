// SVG frames -> PNG sprite sheets (design doc / level-1 §6).
// Usage: node tools/build-sprites.mjs
// Expects: assets-src/<sheet>/<frame-0>.svg ... ; writes public/assets/<sheet>.png with 4 frames per row at 3x.
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

const SRC = 'assets-src';
const OUT = 'public/assets';
const SCALE = 3;
const PER_ROW = 4;

if (!existsSync(SRC)) {
  console.log(`No ${SRC}/ yet — nothing to build.`);
  process.exit(0);
}
mkdirSync(OUT, { recursive: true });

for (const sheet of readdirSync(SRC, { withFileTypes: true }).filter((d) => d.isDirectory())) {
  const dir = join(SRC, sheet.name);
  const frames = readdirSync(dir).filter((f) => f.endsWith('.svg')).sort();
  if (frames.length === 0) continue;

  const first = await sharp(join(dir, frames[0])).metadata();
  const fw = Math.round(first.width * SCALE);
  const fh = Math.round(first.height * SCALE);
  const rows = Math.ceil(frames.length / PER_ROW);

  const composites = await Promise.all(
    frames.map(async (f, i) => ({
      input: await sharp(join(dir, f)).resize(fw, fh, { kernel: 'nearest' }).png().toBuffer(),
      left: (i % PER_ROW) * fw,
      top: Math.floor(i / PER_ROW) * fh,
    })),
  );

  await sharp({ create: { width: fw * PER_ROW, height: fh * rows, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites)
    .png()
    .toFile(join(OUT, `${sheet.name}.png`));

  console.log(`${sheet.name}: ${frames.length} frames, ${fw}x${fh} each -> ${OUT}/${sheet.name}.png`);
}
