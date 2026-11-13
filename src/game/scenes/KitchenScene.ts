import Phaser from 'phaser';
import { getLevel } from '@/content/loadLevel';
import type { Level, Point, Rect, Station } from '@/content/schema';
import {
  createKitchen,
  finishChop,
  tableOf,
  tickKitchen,
  useBroom,
  useNote,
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
import {
  currentOrder,
  expectedDish,
  expireOrder,
  remembers,
  startShift,
  unhappyCount,
  useOrderWindow,
  type OrderEvent,
  type ShiftState,
} from '@/rules/orders';
import { speedMultiplier, status, used } from '@/rules/table';
import { nextStep, type Hint, type HintAction } from '@/rules/hints';
import { fraction, isExpired, startPatience, tickPatience, type Patience } from '@/rules/patience';
import { emptyLedger, ledgerTotal, payoutForDelivered, payoutForExpired, record, type Ledger, type Payout } from '@/rules/economy';
import { loadSave, writeSave, type SaveData } from '@/save/save';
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
/** What closed orders and chopping leave behind: drawn as rubbish, so it is obvious it can go. */
const LEFTOVER_SPRITES: Record<string, string> = { tomato: 'item-scraps', scroll: 'item-crumpled', bubble: 'item-bubble_flat' };

/** Until `npm run sprites` has exported the rubbish sprites, scraps fall back to the dulled old one. */
const STALE_TINT = 0x8a8072;
const OLD_LEFTOVER_SPRITES: Record<string, string> = { tomato: 'item-rest' };

/** `has` tells whether a texture is loaded (new art may not be exported yet). */
function spriteFor(item: Item, has: (key: string) => boolean): { key: string; alpha: number; tint?: number } {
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
    case 'leftover': {
      const rubbish = LEFTOVER_SPRITES[item.ref];
      if (rubbish && has(rubbish)) return { key: rubbish, alpha: 1 };
      const old = OLD_LEFTOVER_SPRITES[item.ref];
      return old ? { key: old, alpha: 1, tint: STALE_TINT } : { key: `item-${item.ref}`, alpha: 0.45 };
    }
    default:
      return { key: `item-${item.ref}`, alpha: 1 };
  }
}

/** What the marker says next to the E key. Controls and recipe steps only, never the lesson. */
const HINT_TEXT: Record<HintAction, string> = {
  read: 'прочитать билет',
  ask: 'переспросить',
  serve: 'отдать блюдо',
  take: 'взять продукт',
  return: 'вернуть в ящик',
  put: 'положить на стол',
  chop: 'нарезать',
  'take-chopped': 'взять нарезку',
  plate: 'выложить на тарелку',
  'pick-up': 'взять блюдо',
  'clear-away': 'взять старое',
  cook: 'в кастрюлю',
  'take-dish': 'снять суп',
  trash: 'выбросить',
  sweep: 'смахнуть всё',
  compact: 'оставить записку',
};

const INK = 0x120a07;
const GOLD = 0xf5c86a;

function boxAt(c: Point, w: number, h: number): Rect {
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}
const cellFrame = (c: Point): Rect => boxAt(c, 90, 54);
const burnerFrame = (c: Point): Rect => boxAt(c, 60, 42);
const toolFrame = (c: Point): Rect => boxAt(c, 54, 60);
/** A crate with the heap of produce above its footprint. */
const crateFrame = (s: Station): Rect => ({ x: s.rect.x, y: s.rect.y - 29, w: s.rect.w, h: s.rect.h + 29 });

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
  private toolSlot?: Station;
  private solids: Station[] = [];

  private save!: SaveData;
  /** tools bought in the shop, in the order they stand in the kitchen */
  private tools: { id: string; x: number; y: number }[] = [];
  /** the waiting customer's patience; null while nobody is waiting */
  private patience: Patience | null = null;
  private timerOn = true;
  /** the player has pressed a key: the first customer's patience does not run before that */
  private started = false;
  private ledger: Ledger = emptyLedger();
  /** tickets the chef has read at least once (to tell "new" from "forgotten") */
  private readOnce = new Set<string>();

  /** Idle hints: seconds standing still / without getting anything done, and whether the marker is up. */
  private idleFor = 0;
  private stuckFor = 0;
  private hinting = false;

  /** What lies in each table cell on screen, and where it rests (for the chopping motion). */
  private cellImages: ({ image: Phaser.GameObjects.Image; y: number } | undefined)[] = [];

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
    this.toolSlot = this.level.stations.find((s) => s.kind === 'upgrade-slot');
    this.save = loadSave();
    this.tools = (this.toolSlot?.tools ?? []).filter((t) => this.save.purchases.includes(t.id));
    // The empty slot is just a mark on the floor; once a tool stands there it is a station.
    this.solids = this.level.stations.filter((s) => s.kind !== 'upgrade-slot' || this.tools.length > 0);
    this.timerOn = this.level.timer.enabled && this.save.settings.timerEnabled;
    this.patience = null;
    this.started = false;
    this.ledger = emptyLedger();
    this.readOnce = new Set();
    this.idleFor = 0;
    this.stuckFor = 0;
    this.hinting = false;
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
    // The empty purchase spot shows a faint broom and lock; bought tools take their place.
    if (this.toolSlot && this.tools.length === 0 && this.textures.exists('slot-ghost')) this.add.image(this.toolSlot.rect.x - 1, this.toolSlot.rect.y - 1, 'slot-ghost').setOrigin(0, 0);
    for (const t of this.tools) this.add.image(t.x, t.y, `tool-${t.id}`);
    this.items = this.add.container(0, 0);
    this.chef = this.add.sprite(this.pos.x, this.pos.y, 'chef', 0).setOrigin(ORIGIN_X.front, ORIGIN_Y);
    this.held = this.add.image(0, 0, 'item-tomato').setVisible(false);
    this.fx = this.add.graphics();

    if (new URLSearchParams(window.location.search).has('debug')) this.drawDebug();
    // Dev-only handle for scripted playthroughs and poking at state from the console.
    if (import.meta.env.DEV) (window as unknown as { __kitchen?: KitchenScene }).__kitchen = this;

    this.keys = this.input.keyboard!.addKeys('W,A,S,D,E') as typeof this.keys;
    const toolNames = this.tools.map((t) => this.level.shop.find((i) => i.id === t.id)?.title ?? t.id).join(' · ');
    hud.mount(this.level, {
      coins: this.save.coins,
      labels: this.toolSlot && this.tools.length ? { [this.toolSlot.id]: toolNames } : {},
    });
    hud.setPatience(this.timerOn ? 1 : null);

    // The timer can be switched off in the pause menu: pick the setting up when play resumes.
    const onResume = (): void => {
      this.save = loadSave();
      this.timerOn = this.level.timer.enabled && this.save.settings.timerEnabled;
      hud.setPatience(this.timerOn && this.patience ? fraction(this.patience) : this.timerOn ? 1 : null);
    };
    this.events.on(Phaser.Scenes.Events.RESUME, onResume);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.events.off(Phaser.Scenes.Events.RESUME, onResume));

    this.redraw();
  }

  // --- customers ----------------------------------------------------------

  private tickCustomers(dt: number): void {
    if (this.customer || this.finished) return;
    this.nextCustomerIn -= dt;
    if (this.nextCustomerIn > 0) return;

    const restart = (): void => {
      overlay.close();
      this.scene.restart();
    };
    if (unhappyCount(this.shift) >= this.level.timer.failAtUnhappy) {
      this.finished = true;
      hud.setHint(null);
      overlay.openShiftFailed(unhappyCount(this.shift), restart);
      return;
    }

    const order = currentOrder(this.shift);
    const spot = this.window?.customer;
    if (!order || !spot) {
      this.finished = true;
      hud.setHint(null);
      this.closeShift(restart);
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
        const data = this.level.orders.find((o) => orderId(o) === order.id);
        this.patience = startPatience(data?.patienceSec ?? this.level.timer.defaultPatienceSec);
        hud.setPatience(this.timerOn ? 1 : null);
        this.progress();
        this.refreshTicket();
      },
    });
  }

  /** Bank the shift's coins and open the shop. */
  private closeShift(onNext: () => void): void {
    this.save = {
      ...this.save,
      coins: this.save.coins + ledgerTotal(this.ledger),
      completedLevels: [...new Set([...this.save.completedLevels, this.level.id])],
    };
    writeSave(this.save);
    const customers = this.shift.orders.map((o, i) => ({ customer: o.customer, happy: this.shift.outcomes[i] === 'served' }));
    overlay.openShop(
      () => ({
        levelNumber: this.level.number,
        ledger: this.ledger,
        customers,
        failAtUnhappy: this.level.timer.failAtUnhappy,
        wallet: this.save.coins,
        items: this.level.shop,
        owned: this.save.purchases,
      }),
      {
        onBuy: (id) => {
          const item = this.level.shop.find((i) => i.id === id);
          if (!item || this.save.purchases.includes(id) || this.save.coins < item.price) return;
          this.save = { ...this.save, coins: this.save.coins - item.price, purchases: [...this.save.purchases, id] };
          writeSave(this.save);
        },
        onNext,
      },
    );
  }

  /** Patience of the customer at the window runs down; when it is gone, so is the customer. */
  private tickPatience(dt: number): void {
    if (!this.patience || this.customer?.phase !== 'wait' || !this.timerOn || !this.started) return;
    this.patience = tickPatience(this.patience, dt);
    hud.setPatience(fraction(this.patience));
    if (!isExpired(this.patience)) return;

    const result = expireOrder(this.state, this.shift);
    this.state = result.kitchen;
    this.shift = result.shift;
    if (result.event.type !== 'expired') return;
    this.pay(payoutForExpired(this.level.economy));
    hud.say('<b>Клиент не дождался.</b>', this.pos, 2200);
    hud.setUnhappy(unhappyCount(this.shift));
    this.dismissCustomer(result.event.order.customer, 'angry');
    this.redraw();
    this.progress();
  }

  private pay(payout: Payout): void {
    const before = ledgerTotal(this.ledger);
    this.ledger = record(this.ledger, payout);
    const after = ledgerTotal(this.ledger);
    hud.setCoins(this.save.coins + after);
    hud.popCoins(after - before);
  }

  /** The customer got an answer: react, then walk off and make room for the next one. */
  private dismissCustomer(name: string, mood: 'happy' | 'angry'): void {
    const c = this.customer;
    const spot = this.window?.customer;
    if (!c || !spot) return;
    c.phase = 'react';
    c.sprite.play(`${name}-${mood}`);
    this.patience = null;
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
    const unread = !remembers(this.state, order);
    if (!unread) this.readOnce.add(order.id);
    const dish = expectedDish(this.shift);
    hud.setTicket({
      dishIcon: dish ? (DISH_SPRITES[dish]?.replace('item-', '') ?? null) : null,
      customer: order.customer,
      unread,
      forgotten: unread && this.readOnce.has(order.id),
      vague: order.vague && !this.shift.clarified,
      ...ticketFields(data, this.shift.clarified),
    });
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
    this.tickPatience(dt);

    if (this.busy) {
      this.busy.remaining -= dt;
      this.moving = false;
      hud.setHint(null);
      // knife strokes: the product jumps on the table, the chef leans into each one
      const chopped = this.cellImages[this.busy.slot];
      if (chopped) chopped.image.y = chopped.y - (this.chopBeat() ? 3 : 0);
      this.drawBar(this.pos.x, this.pos.y - CHEF_FRAME.height - 4, 1 - this.busy.remaining / this.busy.total, 0xfff6e0);
      if (this.busy.remaining <= 0) {
        this.state = finishChop(this.state, this.busy.slot);
        this.busy = null;
        this.redraw();
        this.progress();
      }
      this.animate();
      return;
    }

    this.move(dt);
    this.animate();
    this.tickHint(dt);

    const target = this.findTarget();
    if (target) {
      const f = target.frame;
      this.fx.lineStyle(3, 0x120a07, 1).strokeRect(f.x - 2, f.y - 2, f.w + 4, f.h + 4);
      this.fx.lineStyle(3, 0xfff6e0, 1).strokeRect(f.x + 1, f.y + 1, f.w - 2, f.h - 2);
      if (Phaser.Input.Keyboard.JustDown(this.keys.E)) {
        this.started = true;
        this.interact(target);
      }
    }
  }

  // --- idle hints -----------------------------------------------------------

  /** Something got done: the marker goes away and the waiting starts over. */
  private progress(): void {
    this.idleFor = 0;
    this.stuckFor = 0;
    this.hinting = false;
  }

  /**
   * A player who stands still (or runs around getting nowhere) for a while gets a marker
   * over the next station to use. It stays until that step, or any other, is done.
   */
  private tickHint(dt: number): void {
    const waiting = this.customer?.phase === 'wait';
    if (!waiting) return hud.setHint(null);

    this.idleFor = this.moving ? 0 : this.idleFor + dt;
    this.stuckFor += dt;
    const { idleSec, stuckSec } = this.level.hints;
    if (this.idleFor >= idleSec || this.stuckFor >= stuckSec) this.hinting = true;
    if (!this.hinting) return hud.setHint(null);

    const hint = nextStep(this.state, this.shift, this.cfg, { customerWaiting: waiting, tools: this.tools.map((t) => t.id) });
    const f = hint && this.hintFrame(hint);
    if (!hint || !f) return hud.setHint(null);

    // two-frame bob, in whole art pixels
    const lift = Math.floor(this.time.now / 280) % 2 === 0 ? 0 : 6;
    // at the window the arrow stands beside the customer, not on top of them
    const beside = hint.station === 'window' ? this.window?.customer : undefined;
    const x = Math.round(beside ? beside.x - 110 : f.x + f.w / 2);
    const tip = Math.round(f.y) - 9 - lift;
    this.fx.lineStyle(3, INK, 1).strokeRect(f.x - 5, f.y - 5, f.w + 10, f.h + 10);
    this.fx.lineStyle(3, GOLD, 1).strokeRect(f.x - 2, f.y - 2, f.w + 4, f.h + 4);
    this.drawArrow(x, tip);
    hud.setHint(HINT_TEXT[hint.action], { x, y: tip - 21 - 8 });
  }

  /** What to outline for a hint, in stage px. */
  private hintFrame(hint: Hint): Rect | undefined {
    switch (hint.station) {
      case 'window':
        return this.window?.rect;
      case 'trash':
        return this.level.stations.find((s) => s.kind === 'trash')?.rect;
      case 'pantry': {
        const crate = this.level.stations.find((s) => s.kind === 'pantry' && s.item === hint.item);
        return crate && crateFrame(crate);
      }
      case 'table': {
        const slots = this.table?.slots ?? [];
        const c = slots[hint.slot ?? nearestIndex(this.pos, slots)];
        return c && cellFrame(c);
      }
      case 'stove': {
        const c = this.stove?.burners?.[hint.burner ?? 0];
        return c && burnerFrame(c);
      }
      case 'tool': {
        const t = this.tools.find((tool) => tool.id === hint.tool);
        return t && toolFrame(t);
      }
    }
  }

  /** Pixel arrow pointing down at (x, tip): 7×7 art px at 3×, gold with an ink outline. */
  private drawArrow(x: number, tip: number): void {
    const u = 3;
    // [half width in art px, rows] from the tip upwards: the head, then the shaft
    const rows = [0.5, 1.5, 2.5, 3.5, 1.5, 1.5, 1.5];
    for (const [color, grow] of [[INK, u], [GOLD, 0]] as const) {
      this.fx.fillStyle(color, 1);
      rows.forEach((half, i) => {
        this.fx.fillRect(x - half * u - grow, tip - (i + 1) * u - grow, half * 2 * u + grow * 2, u + grow * 2);
      });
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
    this.started = true;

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

    if (this.busy && this.anims.exists('chop')) {
      key = 'chop';
    } else if (this.celebrating) {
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
      return { station: best, index, frame: cellFrame(c) };
    }
    if (best.kind === 'stove' && best.burners?.length) {
      const index = nearestIndex(this.pos, best.burners);
      const c = best.burners[index]!;
      return { station: best, index, frame: burnerFrame(c) };
    }
    if (best.kind === 'pantry') return { station: best, index: 0, frame: crateFrame(best) };
    if (best.kind === 'upgrade-slot') {
      const index = nearestIndex(this.pos, this.tools);
      return { station: best, index, frame: toolFrame(this.tools[index]!) };
    }
    return { station: best, index: 0, frame: best.rect };
  }

  private interact(target: Target): void {
    const before = { state: this.state, shift: this.shift };
    if (target.station.kind === 'window') {
      // Nobody at the window (or the customer is still walking): nothing to read or hand over.
      if (this.customer?.phase !== 'wait') return;
      const result = useOrderWindow(this.state, this.shift, Math.random());
      this.state = result.kitchen;
      this.shift = result.shift;
      this.reactToOrder(result.event);
    } else {
      const result = this.apply(target);
      if (result.event.type === 'swept' || result.event.type === 'compacted') this.sweepAway(result.state);
      this.state = result.state;
      this.react(result.event);
    }
    if (this.state !== before.state || this.shift !== before.shift || this.busy) this.progress();
    this.redraw();
    this.refreshTicket();
  }

  /** Broom / note: whatever leaves the table slides off and fades instead of just vanishing. */
  private sweepAway(after: KitchenState): void {
    this.state.cells.forEach((item, i) => {
      const p = this.table?.slots?.[i];
      const kept = after.cells[i];
      if (!item || !p || (kept && kept.kind === item.kind && kept.ref === item.ref)) return;
      const { key, alpha, tint } = spriteFor(item, this.has);
      const ghost = this.add.image(p.x, p.y, key).setAlpha(alpha);
      if (tint !== undefined) ghost.setTint(tint);
      this.tweens.add({ targets: ghost, x: p.x + 36, alpha: 0, duration: 360, ease: 'Stepped', easeParams: [6], onComplete: () => ghost.destroy() });
    });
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
        // Tip by the patience left; with the timer off there is no pressure and no tip.
        this.pay(payoutForDelivered(this.timerOn && this.patience ? this.patience : { totalSec: 1, remainingSec: 0 }, this.level.economy));
        // Coins fly off the pan.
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
      case 'upgrade-slot': {
        const tool = this.tools[target.index]?.id;
        const open = currentOrder(this.shift);
        if (tool === 'broom') return useBroom(this.state);
        if (tool === 'note') return useNote(this.state, open ? [open.id] : []);
        return { state: this.state, event: { type: 'none' } };
      }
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
      case 'needs-chop':
        hud.say('Целиком не варят. <b>Сначала нарежь на столе.</b>', this.pos, 2400);
        this.shake();
        // the player is clearly lost: show the marker now instead of waiting for them to stand still
        this.hinting = true;
        break;
      default:
        break;
    }
  }

  /** Two strokes a second while chopping; true on the down stroke. */
  private has = (key: string): boolean => this.textures.exists(key);

  private chopBeat(): boolean {
    return Math.floor(this.time.now / 125) % 2 === 0;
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
    this.cellImages = [];

    this.state.cells.forEach((item, i) => {
      const p = this.table?.slots?.[i];
      if (!item || !p) return;
      const { key, alpha, tint } = spriteFor(item, this.has);
      // tall sprites (24×30 art) carry 4 px of headroom, so nudge them up to sit in the cell
      const tall = this.textures.get(key).getSourceImage().height > 48;
      const image = this.add.image(p.x, p.y - (tall ? 4 : 0), key).setAlpha(alpha);
      if (tint !== undefined) image.setTint(tint);
      this.items.add(image);
      this.cellImages[i] = { image, y: image.y };
    });

    this.state.burners.forEach((b, i) => {
      const p = this.stove?.burners?.[i];
      if (!p) return;
      // a pot always stands on the burner: empty until something is put in
      const key = !b ? 'item-pot_empty' : b.remainingSec > 0 ? 'item-pot_boil' : 'item-pot_done';
      this.items.add(this.add.image(p.x, p.y + 8, key));
    });

    if (this.state.hand) {
      const { key, alpha, tint } = spriteFor(this.state.hand, this.has);
      this.held.setTexture(key).setAlpha(alpha).setScale(0.5).setOrigin(0.5, 1).setVisible(true);
      if (tint !== undefined) this.held.setTint(tint);
      else this.held.clearTint();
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
