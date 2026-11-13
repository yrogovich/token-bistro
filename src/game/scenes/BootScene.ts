import Phaser from 'phaser';

/** Sprites exported from the design canvas into public/assets (see docs/art.md). */
export const ITEM_SPRITES = [
  'tomato', 'onion', 'carrot', 'cheese', 'potato', 'lettuce',
  'plate', 'salad', 'soup', 'pot_empty', 'pot_boil', 'pot_done',
  'tomato_cut', 'rest', 'scroll', 'bubble', 'note',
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
};

/** Customer sheets: 28×36 art px at 3× = 84×108 per frame. Rows: walk, wait, happy, angry. */
export const CUSTOMER_FRAME = { width: 84, height: 108 };
/** seconds per loop of the "wait" row; each character fidgets at their own pace */
const CUSTOMERS: Record<string, { waitSec: number }> = {
  hurry: { waitSec: 1.2 },
  grandma: { waitSec: 1.8 },
  kid: { waitSec: 0.8 },
};

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  preload(): void {
    this.load.image('kitchen-bg', 'assets/kitchen-bg.png');
    this.load.spritesheet('chef', 'assets/chef.png', { frameWidth: CHEF_FRAME.width, frameHeight: CHEF_FRAME.height });
    this.load.image('window-front', 'assets/window-front.png');
    for (const name of Object.keys(CUSTOMERS)) {
      this.load.spritesheet(`customer-${name}`, `assets/customers/${name}.png`, {
        frameWidth: CUSTOMER_FRAME.width,
        frameHeight: CUSTOMER_FRAME.height,
      });
    }
    for (const name of ITEM_SPRITES) this.load.image(`item-${name}`, `assets/items/${name}.png`);
    // Shop tools standing in the kitchen: 16×16 art px at the scene's 3×.
    for (const name of TOOL_SPRITES) this.load.svg(`tool-${name}`, `assets/ui/${name}.svg`, { width: 48, height: 48 });
  }

  create(): void {
    for (const [key, a] of Object.entries(CHEF_ANIMS)) {
      this.anims.create({
        key,
        frames: this.anims.generateFrameNumbers('chef', { start: a.row * 4, end: a.row * 4 + 3 }),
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
    this.scene.start('kitchen', { levelId: 'level-1' });
  }
}
