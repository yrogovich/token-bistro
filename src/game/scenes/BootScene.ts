import Phaser from 'phaser';
import { listLevels } from '@/content/loadLevel';
import { builtShifts, roadShifts } from '@/content/map';
import { nextShift, parseShiftKey } from '@/rules/progress';
import { loadSave } from '@/save/save';
import { lookDefs } from '@/content/extras';
import { wearable } from '@/rules/looks';
import { applyLook, CHEF_FRAME, hatSheet, hatSheetUrl } from '../look';
import { openStart } from '../start';
import { setLang } from '@/i18n/i18n';
import { audio } from '@/audio/audio';

export { CHEF_FRAME };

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
  // the restaurant (level 3): its signature dish, the master's tray under a cloche, the dish off the menu and its recipe page
  'caprese', 'tray', 'salad_chef', 'recipe_page',
] as const;

/** Tools from the shop standing in the kitchen (icons of the Shop and Items boards, tools/build-icons.mjs). */
export const TOOL_SPRITES = ['broom', 'note', 'dishwasher'] as const;

/**
 * The helpers of the back room (the SousChefs board): the master (sous-chef.png), the scout, the
 * planner. 40×38 art px at 3× = 120×114 per frame. Rows: idle, run, work, coming back with the
 * plate. The body is centred on art x=13. Sheet keys are the shop ids that hire them.
 */
export const SOUS_FRAME = { width: 120, height: 114, originX: 13 / 40 };
export const HELPER_SHEETS = ['sous-chef', 'scout', 'planner'] as const;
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
    // one sheet per hat; the 'chef' texture is painted from the one he wears (../look.ts)
    for (const h of lookDefs.hats) this.load.image(hatSheet(h.id), hatSheetUrl(h.id));
    this.load.image('slot-ghost', 'assets/slot-ghost.png');
    for (const id of HELPER_SHEETS) this.load.spritesheet(id, `assets/${id}.png`, { frameWidth: SOUS_FRAME.width, frameHeight: SOUS_FRAME.height });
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
    const save = loadSave();
    setLang(save.settings.lang);
    applyLook(this, wearable(lookDefs, save.purchases, save.look));
    // the first time: language, the chef, the backstory, then the first shift
    if (!save.started) {
      audio.music('title');
      return openStart(this);
    }
    for (const id of HELPER_SHEETS) {
      for (const [state, a] of Object.entries(SOUS_ANIMS)) {
        this.anims.create({
          key: `${id}-${state}`,
          frames: this.anims.generateFrameNumbers(id, { start: a.row * 4, end: a.row * 4 + 3 }),
          duration: a.sec * 1000,
          repeat: a.loop ? -1 : 0,
        });
      }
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
