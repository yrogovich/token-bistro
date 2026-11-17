import Phaser from 'phaser';
import { listLevels } from '@/content/loadLevel';
import { builtShifts, roadShifts } from '@/content/map';
import { nextShift, parseShiftKey } from '@/rules/progress';
import { loadSave } from '@/save/save';

/** Sprites exported from the design canvas into public/assets (see docs/art.md). */
export const ITEM_SPRITES = [
  'tomato', 'cucumber', 'bread', 'sausage',
  'plate', 'salad', 'soup', 'pot_empty', 'pot_boil', 'pot_done',
  'tomato_cut', 'rest', 'scroll', 'bubble', 'note',
  'scraps', 'crumpled', 'bubble_flat', 'plates_1', 'plates_2', 'plates_3', 'dirty_1', 'dirty_3',
  'cucumber_cut', 'sausage_cut', 'plate_bread', 'sandwich', 'salad_cucumber', 'sandwich_bare',
  'bruschetta', 'solyanka', 'bruschetta_bare',
  'card',
  // the bistro's pantry and dishes (level 2)
  'lettuce', 'mushroom', 'crepe', 'cheese',
  'lettuce_cut', 'mushroom_cut', 'cheese_cut', 'plate_crepe', 'crepe_cheese', 'crepe_cheese_bare', 'crepe_mushroom',
  'crepe_mushroom_bare', 'crepe_full', 'salad_green', 'cheese_plate', 'salad_cheese', 'soup_mushroom',
  // the restaurant (level 3): its signature dish and the sous-chef's tray under a cloche
  'caprese', 'tray',
] as const;

/** Tools from the shop (icons of the Shop board, tools/build-icons.mjs). */
export const TOOL_SPRITES = ['broom', 'note'] as const;

/** Chef sheet: 48×42 art px at 3× = 144×126 per frame, 4 frames per row. */
export const CHEF_FRAME = { width: 144, height: 126 };

/** row in the sheet, seconds per loop, loops forever? */
const CHEF_ANIMS: Record<string, { row: number; sec: number; loop: boolean }> = {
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

/**
 * The sous-chef (Мастер на все руки of the SousChefs board): 40×38 art px at 3× = 120×114 per
 * frame. Rows: idle, run, work, coming back with the plate. His body is centred on art x=13.
 */
export const SOUS_FRAME = { width: 120, height: 114, originX: 13 / 40 };
const SOUS_ANIMS: Record<string, { row: number; sec: number; loop: boolean }> = {
  idle: { row: 0, sec: 1.6, loop: true },
  run: { row: 1, sec: 0.44, loop: true },
  work: { row: 2, sec: 0.8, loop: true },
  return: { row: 3, sec: 0.48, loop: false },
};

/**
 * Customer sheets: 28×36 art px at 3× = 84×108 per frame. Rows: walk, wait, happy, angry.
 * The person always stands in the first 84 px of the frame; a wider frame has company to the right.
 */
export const CUSTOMER_FRAME = { width: 84, height: 108 };
/**
 * waitSec: seconds per loop of the "wait" row; each character fidgets at their own pace.
 * width: frame width when it is not the usual one (the girl's dog walks next to her).
 */
const CUSTOMERS: Record<string, { waitSec: number; width?: number }> = {
  hurry: { waitSec: 1.2 },
  grandma: { waitSec: 1.8 },
  kid: { waitSec: 0.8 },
  dogwalker: { waitSec: 1.4, width: 138 },
  student: { waitSec: 1.2 },
  builder: { waitSec: 1.6 },
  // the bistro's own regulars (level 2)
  tourist: { waitSec: 1.3 },
  artist: { waitSec: 1.8 },
  critic: { waitSec: 1.0 },
};

/**
 * Where the person's feet are across the frame, as a sprite origin.
 * `mirrored`: the sheet is flipped, so the company stands to the left.
 */
export function customerOriginX(name: string, mirrored = false): number {
  const x = CUSTOMER_FRAME.width / 2 / (CUSTOMERS[name]?.width ?? CUSTOMER_FRAME.width);
  return mirrored ? 1 - x : x;
}

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  preload(): void {
    // each kitchen's background and the window frame drawn over its customers
    for (const level of listLevels()) {
      this.load.image(level.background, `assets/${level.background}.png`);
      this.load.image(level.windowFront.image, `assets/${level.windowFront.image}.png`);
    }
    this.load.spritesheet('chef', 'assets/chef.png', { frameWidth: CHEF_FRAME.width, frameHeight: CHEF_FRAME.height });
    this.load.image('slot-ghost', 'assets/slot-ghost.png');
    this.load.spritesheet('sous-chef', 'assets/sous-chef.png', { frameWidth: SOUS_FRAME.width, frameHeight: SOUS_FRAME.height });
    for (const [name, c] of Object.entries(CUSTOMERS)) {
      this.load.spritesheet(`customer-${name}`, `assets/customers/${name}.png`, {
        frameWidth: c.width ?? CUSTOMER_FRAME.width,
        frameHeight: CUSTOMER_FRAME.height,
      });
    }
    for (const name of ITEM_SPRITES) this.load.image(`item-${name}`, `assets/items/${name}.png`);
    // Shop tools standing in the kitchen: 16×16 art px at the scene's 3×.
    for (const name of TOOL_SPRITES) this.load.svg(`tool-${name}`, `assets/ui/${name}.svg`, { width: 48, height: 48 });
    // "this can be chopped" mark over a product on the table: 16×16 art px at the table items' 2×
    this.load.svg('mark-knife', 'assets/ui/knife.svg', { width: 32, height: 32 });
  }

  create(): void {
    // frameTotal counts the sheet's frames plus the whole-image "__BASE" frame
    const chefFrames = this.textures.get('chef').frameTotal - 1;
    for (const [key, a] of Object.entries(CHEF_ANIMS)) {
      // a state drawn on the canvas but not exported into the sheet yet is skipped
      if (a.row * 4 + 3 >= chefFrames) continue;
      this.anims.create({
        key,
        frames: this.anims.generateFrameNumbers('chef', { start: a.row * 4, end: a.row * 4 + 3 }),
        duration: a.sec * 1000,
        repeat: a.loop ? -1 : 0,
      });
    }
    for (const [state, a] of Object.entries(SOUS_ANIMS)) {
      this.anims.create({
        key: `sous-${state}`,
        frames: this.anims.generateFrameNumbers('sous-chef', { start: a.row * 4, end: a.row * 4 + 3 }),
        duration: a.sec * 1000,
        repeat: a.loop ? -1 : 0,
      });
    }
    for (const [name, c] of Object.entries(CUSTOMERS)) {
      const rows: [string, number][] = [['walk', 0.5], ['wait', c.waitSec], ['happy', 0.8], ['angry', 0.6]];
      rows.forEach(([state, sec], row) => {
        this.anims.create({
          key: `${name}-${state}`,
          frames: this.anims.generateFrameNumbers(`customer-${name}`, { start: row * 4, end: row * 4 + 3 }),
          duration: sec * 1000,
          repeat: -1,
        });
      });
    }
    // straight to the shift the player has not finished yet
    const next = nextShift(roadShifts(), builtShifts(), loadSave().completedShifts);
    const at = next ? parseShiftKey(next) : { levelId: 'level-1', shift: 1 };
    this.scene.start('kitchen', at);
  }
}
