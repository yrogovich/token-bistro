import Phaser from 'phaser';
import { getLevel } from '@/content/loadLevel';
import type { Level, Point, Rect, Station } from '@/content/schema';
import {
  createKitchen,
  finishChop,
  tableOf,
  tickKitchen,
  usePantry,
  useStove,
  useTable,
  useTrash,
  type Item,
  type KitchenConfig,
  type KitchenEvent,
  type KitchenState,
  type Result,
} from '@/rules/kitchen';
import { currentOrder, startShift, unhappyCount, useOrderWindow, type OrderEvent, type ShiftState } from '@/rules/orders';
import { speedMultiplier, status, used } from '@/rules/table';
import { orderId, ticketFields, toOrderDefs } from '@/content/orders';
import { hud } from '@/ui/hud';
import { overlay } from '@/ui/overlay';
import { clamp, distToRect, nearestIndex, overlaps } from '../layout';
import { CHEF_FRAME } from './BootScene';

/** The chef's footprint on the floor (half extents, px). Position = feet point. */
const FEET = { hw: 14, hh: 6 };
/** How close the feet must be to a station's footprint to use it (px). */
const REACH = 30;
/** Footprints: one every STEP px of running, fading over PRINT_LIFE seconds (art: 4×2 px at 3×). */
const STEP = 34;
const PRINT_LIFE = 3.6;
/** Pause between one customer leaving and the next walking in (s). */
const NEXT_CUSTOMER_SEC = 0.9;

/**
 * Sprite frames are 48×42 art px. In frames facing right/front the body is centred on art
 * x=16; in the mirrored ones (run_left, run_up, flipped carry) on x=32. Feet sit at the bottom.
 */
const ORIGIN_Y = 41 / 42;
const ORIGIN_X = { front: 16 / 48, mirrored: 32 / 48 };

const DISH_SPRITES: Record<string, string> = { 'tomato-salad': 'item-salad', 'tomato-soup': 'item-soup' };
const CHOPPED_SPRITES: Record<string, string> = { tomato: 'item-tomato_cut' };
const LEFTOVER_SPRITES: Record<string, string> = { tomato: 'item-rest' };

function spriteFor(item: Item): { key: string; alpha: number } {
  switch (item.kind) {
    case 'ticket':
    case 'rules':
      return { key: 'item-scroll', alpha: 1 };
    case 'clarification':
      return { key: 'item-bubble', alpha: 1 };
    case 'note':
      return { key: 'item-note', alpha: 1 };
    case 'dish':
      return { key: DISH_SPRITES[item.ref] ?? 'item-plate', alpha: 1 };
    case 'chopped':
      return { key: CHOPPED_SPRITES[item.ref] ?? `item-${item.ref}`, alpha: 1 };
    case 'leftover':
      return LEFTOVER_SPRITES[item.ref]
        ? { key: LEFTOVER_SPRITES[item.ref]!, alpha: 1 }
        : { key: `item-${item.ref}`, alpha: 0.45 };
    default:
      return { key: `item-${item.ref}`, alpha: 1 };
  }
}

interface Target {
  station: Station;
  /** table cell / burner index, when the station has several spots */
  index: number;
  /** what to outline on screen */
  frame: Rect;
}

type Facing = 'down' | 'up' | 'left' | 'right';

/** in: walking to the window · wait: can be served · react: happy/angry · out: walking away */
type CustomerPhase = 'in' | 'wait' | 'react' | 'out';

/**
 * The kitchen. Rendering and input only: every rule (what E does, when the table is full,
 * how slow the chef gets) lives in src/rules and is called from here.
 */
export class KitchenScene extends Phaser.Scene {
  private level!: Level;
  private cfg!: KitchenConfig;
  private state!: KitchenState;
  private shift!: ShiftState;

  private pos: Point = { x: 0, y: 0 };
  private facing: Facing = 'down';
  private moving = false;
  private celebrating = false;

  private chef!: Phaser.GameObjects.Sprite;
  private held!: Phaser.GameObjects.Image;
  private keys!: Record<'W' | 'A' | 'S' | 'D' | 'E', Phaser.Input.Keyboard.Key>;
  private items!: Phaser.GameObjects.Container;
  private fx!: Phaser.GameObjects.Graphics;

  private customers!: Phaser.GameObjects.Container;
  private customer: { sprite: Phaser.GameObjects.Sprite; phase: CustomerPhase } | null = null;
  private nextCustomerIn = 0;
  private finished = false;

  private steps!: Phaser.GameObjects.Graphics;
  private prints: { x: number; y: number; age: number }[] = [];
  private sinceStep = 0;
  private stepSide = 1;

  private table?: Station;
  private stove?: Station;
  private window?: Station;
  private solids: Station[] = [];

  /** Chopping in progress: the chef stands still until it is done. */
  private busy: { slot: number; remaining: number; total: number } | null = null;

  constructor() {
    super('kitchen');
  }

  init(data?: { levelId?: string }): void {
    this.level = getLevel(data?.levelId ?? this.level?.id ?? 'level-1');
    this.table = this.level.stations.find((s) => s.kind === 'table');
    this.stove = this.level.stations.find((s) => s.kind === 'stove');
    this.window = this.level.stations.find((s) => s.kind === 'window');
    this.solids = this.level.stations.filter((s) => s.kind !== 'upgrade-slot');
    this.cfg = {
      table: this.level.table,
      burners: this.stove?.burners?.length ?? 0,
      recipes: this.level.recipes,
      defaultChopSec: 2,
      defaultCookSec: this.stove?.cookSec ?? 10,
    };
    this.state = createKitchen(this.cfg);
    this.shift = startShift(toOrderDefs(this.level));
    this.customer = null;
    this.nextCustomerIn = NEXT_CUSTOMER_SEC;
    this.finished = false;
    this.prints = [];
    this.sinceStep = 0;
    this.pos = { ...this.level.chefStart };
    this.facing = 'down';
    this.busy = null;
    this.celebrating = false;
  }

  create(): void {
    this.add.image(0, 0, this.level.background).setOrigin(0, 0);
    // Customers stand behind the window: between the background and the window frame layer.
    this.customers = this.add.container(0, 0);
    this.add.image(430, 160, 'window-front').setOrigin(0, 0);

    this.steps = this.add.graphics();
    this.items = this.add.container(0, 0);
    this.chef = this.add.sprite(this.pos.x, this.pos.y, 'chef', 0).setOrigin(ORIGIN_X.front, ORIGIN_Y);
    this.held = this.add.image(0, 0, 'item-tomato').setVisible(false);
    this.fx = this.add.graphics();

    if (new URLSearchParams(window.location.search).has('debug')) this.drawDebug();
    // Dev-only handle for scripted playthroughs and poking at state from the console.
    if (import.meta.env.DEV) (window as unknown as { __kitchen?: KitchenScene }).__kitchen = this;

    this.keys = this.input.keyboard!.addKeys('W,A,S,D,E') as typeof this.keys;
    hud.mount(this.level);
    this.redraw();
  }

  // --- customers ----------------------------------------------------------

  private tickCustomers(dt: number): void {
    if (this.customer || this.finished) return;
    this.nextCustomerIn -= dt;
    if (this.nextCustomerIn > 0) return;

    const order = currentOrder(this.shift);
    const spot = this.window?.customer;
    if (!order || !spot) {
      this.finished = true;
      const served = this.shift.outcomes.filter((o) => o === 'served').length;
      overlay.openShiftEnd({ served, unhappy: unhappyCount(this.shift), total: this.shift.orders.length }, () => {
        overlay.close();
        this.scene.restart();
      });
      return;
    }

    const sprite = this.add.sprite(spot.enterFrom, spot.y, `customer-${order.customer}`).setOrigin(0.5, 1);
    sprite.play(`${order.customer}-walk`);
    this.customers.add(sprite);
    this.customer = { sprite, phase: 'in' };
    this.tweens.add({
      targets: sprite,
      x: spot.x,
      duration: 900,
      onComplete: () => {
        if (!this.customer) return;
        this.customer.phase = 'wait';
        sprite.play(`${order.customer}-wait`);
        this.refreshTicket();
      },
    });
  }

  /** The customer got an answer: react, then walk off and make room for the next one. */
  private dismissCustomer(name: string, mood: 'happy' | 'angry'): void {
    const c = this.customer;
    const spot = this.window?.customer;
    if (!c || !spot) return;
    c.phase = 'react';
    c.sprite.play(`${name}-${mood}`);
    hud.setTicket(null);
    this.time.delayedCall(1400, () => {
      c.phase = 'out';
      c.sprite.play(`${name}-walk`);
      this.tweens.add({
        targets: c.sprite,
        x: spot.exitTo,
        duration: 800,
        onComplete: () => {
          c.sprite.destroy();
          this.customer = null;
          this.nextCustomerIn = NEXT_CUSTOMER_SEC;
        },
      });
    });
  }

  /** Show the current order's ticket: blank until read, three fields after. */
  private refreshTicket(): void {
    const order = currentOrder(this.shift);
    if (!order || this.customer?.phase !== 'wait') return hud.setTicket(null);
    const data = this.level.orders.find((o) => orderId(o) === order.id);
    if (!data) return hud.setTicket(null);
    const unread = !this.state.cells.some((c) => c?.kind === 'ticket' && c.ref === order.id);
    hud.setTicket({ customer: order.customer, unread, vague: order.vague && !this.shift.clarified, ...ticketFields(data, this.shift.clarified) });
  }

  update(_time: number, delta: number): void {
    const dt = delta / 1000;

    const before = this.state;
    this.state = tickKitchen(this.state, dt);
    if (before.burners.some((b, i) => b && b.remainingSec > 0 && this.state.burners[i]?.remainingSec === 0)) this.redraw();

    this.fx.clear();
    this.drawBurnerBars();
    this.tickCustomers(dt);
    this.drawPrints(dt);
    if (this.finished) return this.animate();

    if (this.busy) {
      this.busy.remaining -= dt;
      this.moving = false;
      this.drawBar(this.pos.x, this.pos.y - CHEF_FRAME.height - 4, 1 - this.busy.remaining / this.busy.total, 0xfff6e0);
      if (this.busy.remaining <= 0) {
        this.state = finishChop(this.state, this.busy.slot);
        this.busy = null;
        this.redraw();
      }
      this.animate();
      return;
    }

    this.move(dt);
    this.animate();

    const target = this.findTarget();
    if (target) {
      const f = target.frame;
      this.fx.lineStyle(3, 0x120a07, 1).strokeRect(f.x - 2, f.y - 2, f.w + 4, f.h + 4);
      this.fx.lineStyle(3, 0xfff6e0, 1).strokeRect(f.x + 1, f.y + 1, f.w - 2, f.h - 2);
      if (Phaser.Input.Keyboard.JustDown(this.keys.E)) this.interact(target);
    }
  }

  // --- movement -----------------------------------------------------------

  private move(dt: number): void {
    let dx = 0;
    let dy = 0;
    if (this.keys.W.isDown) dy -= 1;
    if (this.keys.S.isDown) dy += 1;
    if (this.keys.A.isDown) dx -= 1;
    if (this.keys.D.isDown) dx += 1;
    this.moving = dx !== 0 || dy !== 0;
    if (!this.moving) return;

    this.facing = dx !== 0 ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';

    // A cluttered table slows the chef down: the pain of a full context is measured in time.
    const step = this.level.chef.speed * speedMultiplier(tableOf(this.state), this.cfg.table) * dt;
    const len = Math.hypot(dx, dy);
    const f = this.level.floor;

    const before = { ...this.pos };
    const nx = clamp(this.pos.x + (dx / len) * step, f.x + FEET.hw, f.x + f.w - FEET.hw);
    if (!this.blocked({ x: nx, y: this.pos.y })) this.pos.x = nx;
    const ny = clamp(this.pos.y + (dy / len) * step, f.y + FEET.hh, f.y + f.h - FEET.hh);
    if (!this.blocked({ x: this.pos.x, y: ny })) this.pos.y = ny;
    this.leavePrints(Math.hypot(this.pos.x - before.x, this.pos.y - before.y));
  }

  /** Every STEP px of actual running, one foot (alternating sides) leaves a mark on the floor. */
  private leavePrints(moved: number): void {
    this.sinceStep += moved;
    if (this.sinceStep < STEP) return;
    this.sinceStep = 0;
    this.stepSide = -this.stepSide;
    const sideways = this.facing === 'left' || this.facing === 'right';
    const x = this.pos.x + (sideways ? 0 : 7 * this.stepSide);
    const y = this.pos.y + (sideways ? 4 * this.stepSide : 0);
    this.prints.push({ x: Math.round(x / 3) * 3, y: Math.round(y / 3) * 3, age: 0 });
  }

  private drawPrints(dt: number): void {
    this.steps.clear();
    this.prints = this.prints.filter((p) => (p.age += dt) < PRINT_LIFE);
    for (const p of this.prints) {
      this.steps.fillStyle(0x8b5530, 0.28 * Math.min(1, 2 * (1 - p.age / PRINT_LIFE))).fillRect(p.x - 6, p.y - 3, 12, 6);
    }
  }

  private blocked(p: Point): boolean {
    return this.solids.some((s) => overlaps(p, FEET.hw, FEET.hh, s.rect));
  }

  /** Pick the animation for the current state and put the sprite (and the carried item) in place. */
  private animate(): void {
    const carrying = this.state.hand !== null;
    const cluttered = status(tableOf(this.state), this.cfg.table) !== 'ok';
    let key = 'idle';
    let flip = false;
    let mirrored = false;

    if (this.celebrating) {
      key = 'tips';
    } else if (carrying) {
      key = 'carry';
      flip = this.facing === 'left';
      mirrored = flip;
    } else if (this.moving && cluttered) {
      key = 'overloaded';
    } else if (this.moving) {
      key = `run_${this.facing}`;
      mirrored = this.facing === 'left' || this.facing === 'up';
    }

    if (this.chef.anims.currentAnim?.key !== key) this.chef.play(key);
    if (key === 'carry' && !this.moving) this.chef.anims.pause(this.chef.anims.currentAnim!.frames[0]);
    else if (this.chef.anims.isPaused) this.chef.anims.resume();

    this.chef.setFlipX(flip);
    this.chef.setOrigin(mirrored ? ORIGIN_X.mirrored : ORIGIN_X.front, ORIGIN_Y);
    this.chef.setPosition(Math.round(this.pos.x), Math.round(this.pos.y));

    // The carried item rides on top of the hat.
    this.held.setPosition(Math.round(this.pos.x), Math.round(this.pos.y) - 92);
    hud.avoid({ x: this.pos.x - 52, y: this.pos.y - 122, w: 104, h: 122 });
  }

  // --- interaction --------------------------------------------------------

  private findTarget(): Target | undefined {
    let best: Station | undefined;
    let bestD = REACH;
    for (const s of this.solids) {
      if (s.locked || s.kind === 'sink') continue;
      const d = distToRect(this.pos, s.rect);
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    if (!best) return undefined;

    if (best.kind === 'table' && best.slots?.length) {
      const index = nearestIndex(this.pos, best.slots);
      const c = best.slots[index]!;
      return { station: best, index, frame: { x: c.x - 45, y: c.y - 27, w: 90, h: 54 } };
    }
    if (best.kind === 'stove' && best.burners?.length) {
      const index = nearestIndex(this.pos, best.burners);
      const c = best.burners[index]!;
      return { station: best, index, frame: { x: c.x - 30, y: c.y - 21, w: 60, h: 42 } };
    }
    if (best.kind === 'pantry') {
      // include the heap of produce above the crate's footprint
      return { station: best, index: 0, frame: { x: best.rect.x, y: best.rect.y - 29, w: best.rect.w, h: best.rect.h + 29 } };
    }
    return { station: best, index: 0, frame: best.rect };
  }

  private interact(target: Target): void {
    if (target.station.kind === 'window') {
      // Nobody at the window (or the customer is still walking): nothing to read or hand over.
      if (this.customer?.phase !== 'wait') return;
      const result = useOrderWindow(this.state, this.shift, Math.random());
      this.state = result.kitchen;
      this.shift = result.shift;
      this.reactToOrder(result.event);
    } else {
      const result = this.apply(target);
      this.state = result.state;
      this.react(result.event);
    }
    this.redraw();
    this.refreshTicket();
  }

  private reactToOrder(event: OrderEvent): void {
    switch (event.type) {
      case 'full':
        hud.say('<b>Стол полон.</b> Билет некуда положить.', this.pos);
        this.shake();
        break;
      case 'forgot':
        hud.say('Шеф не помнит заказ. Прочитай билет у окна.', this.pos);
        this.shake();
        break;
      case 'wrong-dish':
        hud.say('Клиент заказывал другое.', this.pos, 1600);
        this.shake();
        break;
      case 'served':
        // Coins fly off the pan. Real tips arrive with the economy (step 3).
        this.celebrating = true;
        this.chef.once(Phaser.Animations.Events.ANIMATION_COMPLETE_KEY + 'tips', () => (this.celebrating = false));
        this.dismissCustomer(event.order.customer, 'happy');
        break;
      case 'rejected':
        hud.say('<b>«Не то!»</b> Расплывчатый заказ стоило уточнить.', this.pos, 2600);
        hud.setUnhappy(unhappyCount(this.shift));
        this.dismissCustomer(event.order.customer, 'angry');
        break;
      default:
        break;
    }
  }

  private apply(target: Target): Result {
    switch (target.station.kind) {
      case 'pantry':
        return usePantry(this.state, target.station.item ?? '');
      case 'table':
        return useTable(this.state, this.cfg, target.index);
      case 'stove':
        return useStove(this.state, this.cfg, target.index);
      case 'trash':
        return useTrash(this.state);
      default:
        return { state: this.state, event: { type: 'none' } };
    }
  }

  private react(event: KitchenEvent): void {
    switch (event.type) {
      case 'chop-start':
        this.busy = { slot: event.slot, remaining: event.sec, total: event.sec };
        break;
      case 'full':
        hud.say('<b>Стол полон.</b> Положить некуда, а старое мешает.', this.pos);
        this.shake();
        break;
      case 'not-ready':
        hud.say('Ещё готовится.', this.pos, 1200);
        break;
      case 'burners-busy':
        hud.say('Обе конфорки заняты.', this.pos, 1500);
        this.shake();
        break;
      case 'no-recipe':
        this.shake();
        break;
      default:
        break;
    }
  }

  private shake(): void {
    this.tweens.add({
      targets: this.chef,
      angle: { from: -6, to: 6 },
      duration: 60,
      yoyo: true,
      repeat: 2,
      onComplete: () => this.chef.setAngle(0),
    });
  }

  // --- drawing ------------------------------------------------------------

  private redraw(): void {
    this.items.removeAll(true);

    this.state.cells.forEach((item, i) => {
      const p = this.table?.slots?.[i];
      if (!item || !p) return;
      const { key, alpha } = spriteFor(item);
      // tall sprites (24×30 art) carry 4 px of headroom, so nudge them up to sit in the cell
      const tall = this.textures.get(key).getSourceImage().height > 48;
      this.items.add(this.add.image(p.x, p.y - (tall ? 4 : 0), key).setAlpha(alpha));
    });

    this.state.burners.forEach((b, i) => {
      const p = this.stove?.burners?.[i];
      if (!b || !p) return;
      this.items.add(this.add.image(p.x, p.y + 8, b.remainingSec > 0 ? 'item-pot_boil' : 'item-pot_done'));
    });

    if (this.state.hand) {
      const { key, alpha } = spriteFor(this.state.hand);
      this.held.setTexture(key).setAlpha(alpha).setScale(0.5).setOrigin(0.5, 1).setVisible(true);
    } else {
      this.held.setVisible(false);
    }

    const table = tableOf(this.state);
    hud.setTable(used(table), this.cfg.table.capacity, status(table, this.cfg.table));
  }

  private drawBurnerBars(): void {
    this.state.burners.forEach((b, i) => {
      const p = this.stove?.burners?.[i];
      if (!b || !p || b.remainingSec <= 0) return;
      this.drawBar(p.x, p.y - 34, 1 - b.remainingSec / b.totalSec, 0xf2c230);
    });
  }

  /** Pixel progress bar centred at (x, y). */
  private drawBar(x: number, y: number, progress: number, color: number): void {
    const w = 48;
    const h = 6;
    const left = Math.round(x - w / 2);
    const top = Math.round(y - h / 2);
    this.fx.fillStyle(0x120a07, 1).fillRect(left - 3, top - 3, w + 6, h + 6);
    this.fx.fillStyle(0x4a2416, 1).fillRect(left, top, w, h);
    this.fx.fillStyle(color, 1).fillRect(left, top, Math.round((w * clamp(progress, 0, 1)) / 3) * 3, h);
  }

  /** `?debug` in the URL: footprints, spots and the walkable floor over the art. */
  private drawDebug(): void {
    const g = this.add.graphics();
    const f = this.level.floor;
    g.lineStyle(1, 0x00ffff, 0.8).strokeRect(f.x, f.y, f.w, f.h);
    for (const s of this.level.stations) {
      g.lineStyle(2, s.kind === 'upgrade-slot' ? 0x888888 : 0xff00ff, 0.9).strokeRect(s.rect.x, s.rect.y, s.rect.w, s.rect.h);
      g.fillStyle(0xffff00, 1);
      for (const p of [...(s.slots ?? []), ...(s.burners ?? [])]) g.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
  }
}
