import type Phaser from 'phaser';
import { lookDefs } from '@/content/extras';
import type { Look } from '@/rules/looks';

/**
 * The chef as the player made him: the sheet of his hat (chef.png is the toque, chef-<hat>.png the
 * others), his body's oranges swapped for his colour, registered as the 'chef' texture with its
 * animations. The same picture goes to CSS (--chef-sheet) for the map and the start screens.
 */

/** Chef sheet: 48×42 art px at 3× = 144×126 per frame, 4 frames per row. */
export const CHEF_FRAME = { width: 144, height: 126 };

/** row in the sheet, seconds per loop, loops forever? */
export const CHEF_ANIMS: Record<string, { row: number; sec: number; loop: boolean }> = {
  idle: { row: 0, sec: 1.6, loop: true },
  run_down: { row: 1, sec: 0.48, loop: true },
  run_right: { row: 2, sec: 0.48, loop: true },
  run_left: { row: 3, sec: 0.48, loop: true },
  run_up: { row: 4, sec: 0.48, loop: true },
  carry: { row: 5, sec: 0.56, loop: true },
  tips: { row: 6, sec: 0.9, loop: false },
  overloaded: { row: 7, sec: 1.3, loop: true },
  chop: { row: 8, sec: 0.5, loop: true },
  wash: { row: 9, sec: 0.6, loop: true },
};

/** The texture key a hat's sheet is loaded under. */
export const hatSheet = (hat: string): string => `chef-src-${hat}`;
export const hatSheetUrl = (hat: string): string => (hat === 'toque' ? 'assets/chef.png' : `assets/chef-${hat}.png`);

/** The hat's sheet in the look's colour, on a canvas. */
export function paintChef(scene: Phaser.Scene, look: Look): HTMLCanvasElement {
  const key = scene.textures.exists(hatSheet(look.hat)) ? hatSheet(look.hat) : hatSheet('toque');
  const src = scene.textures.get(key).getSourceImage() as HTMLImageElement;
  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const g = canvas.getContext('2d')!;
  g.drawImage(src, 0, 0);
  const map = lookDefs.colors.find((c) => c.id === look.color)?.map;
  if (map) {
    const rgb = (hex: string): number => parseInt(hex.slice(1), 16);
    const swap = new Map(Object.entries(map).map(([from, to]) => [rgb(from), rgb(to)]));
    const img = g.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] === 0) continue;
      const to = swap.get((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
      if (to === undefined) continue;
      d[i] = to >> 16;
      d[i + 1] = (to >> 8) & 255;
      d[i + 2] = to & 255;
    }
    g.putImageData(img, 0, 0);
  }
  return canvas;
}

/**
 * Dress the chef. The 'chef' texture is a canvas made once, with the sheet's frames and the
 * animations on it; a new look is painted into the same canvas, so sprites and animations that
 * already use it change with it.
 */
export function applyLook(scene: Phaser.Scene, look: Look): void {
  const painted = paintChef(scene, look);
  let tex = scene.textures.exists('chef') ? (scene.textures.get('chef') as Phaser.Textures.CanvasTexture) : undefined;
  if (!tex || !('context' in tex)) {
    tex = scene.textures.createCanvas('chef', painted.width, painted.height)!;
    const cols = Math.floor(painted.width / CHEF_FRAME.width);
    const rows = Math.floor(painted.height / CHEF_FRAME.height);
    for (let i = 0; i < cols * rows; i++) {
      tex.add(i, 0, (i % cols) * CHEF_FRAME.width, Math.floor(i / cols) * CHEF_FRAME.height, CHEF_FRAME.width, CHEF_FRAME.height);
    }
    for (const [key, a] of Object.entries(CHEF_ANIMS)) {
      if (a.row * 4 + 3 >= cols * rows || scene.anims.exists(key)) continue;
      scene.anims.create({
        key,
        frames: Array.from({ length: 4 }, (_, k) => ({ key: 'chef', frame: a.row * 4 + k })),
        duration: a.sec * 1000,
        repeat: a.loop ? -1 : 0,
      });
    }
  }
  tex.context.clearRect(0, 0, painted.width, painted.height);
  tex.context.drawImage(painted, 0, 0);
  tex.refresh();
  document.documentElement.style.setProperty('--chef-sheet', `url(${painted.toDataURL()})`);
}
