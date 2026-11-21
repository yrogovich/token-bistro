import Phaser from 'phaser';
import { getLevel } from '@/content/loadLevel';
import { builtShifts, levelMap, roadShifts } from '@/content/map';
import type { Level, Point, Rect, Shift, Station } from '@/content/schema';
import {
  cardOnShelf,
  createKitchen,
  finishChop,
  finishRecipe,
  isChoppable,
  finishWash,
  partsOf,
  returnCards,
  tableOf,
  takeFromSill,
  tickKitchen,
  useBroom,
  useNote,
  usePantry,
  useShelf,
  useSink,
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
  arrive,
  currentOrder,
  dishesOf,
  expectedDish,
  expireOrder,
  isBanquet,
  isClarified,
  isShiftOver,
  openOrders,
  remembers,
  startShift,
  unhappyCount,
  useOrderWindow,
  wantedDishes,
  type OrderDef,
  type OrderEvent,
  type ShiftState,
} from '@/rules/orders';
import { speedMultiplier, status, used } from '@/rules/table';
import { nextStep, type Hint, type HintAction } from '@/rules/hints';
import { recipeStrip } from '@/rules/recipes';
import { bestStars, levelStates, nextShift, shiftKey, starsFor } from '@/rules/progress';
import { fraction, isExpired, startPatience, tickPatience, type Patience } from '@/rules/patience';
import { emptyLedger, ledgerTotal, payoutForDelivered, payoutForExpired, payoutForPart, payoutForSous, record, type Ledger, type Payout } from '@/rules/economy';
import { dropLeftOrders, FREE, inBackRoom, tickCrew, useBackRoom, type Crew, type HelperConfig } from '@/rules/sous';
import { lookupFor, useArchive } from '@/rules/research';
import { boostedConfig, boostsOf, NO_BOOSTS, washByItself, type Boosts } from '@/rules/upgrades';
import { upgradeEffects } from '@/content/extras';
import { getLang, key, t } from '@/i18n/i18n';
import { openWardrobe, pickLanguage } from '../start';
import { audio } from '@/audio/audio';

/** What each happening at a station sounds like (content/audio/sfx.json). */
const KITCHEN_SOUNDS: Partial<Record<KitchenEvent['type'], string>> = {
  picked: 'pick',
  placed: 'put',
  returned: 'put',
  'card-returned': 'put',
  plated: 'plate',
  cooking: 'plop',
  'plate-returned': 'plate',
  'in-sink': 'plate',
  'wash-start': 'wash',
  trashed: 'trash',
  swept: 'sweep',
  compacted: 'scribble',
  'burners-busy': 'refuse',
  'keep-plate': 'refuse',
};
/** ...and at the window. */
const ORDER_SOUNDS: Partial<Record<OrderEvent['type'], string>> = {
  'ticket-read': 'paper',
  clarified: 'paper',
  'served-part': 'coin',
  served: 'coins',
  rejected: 'angry',
  'wrong-dish': 'refuse',
  'ask-book': 'refuse',
  full: 'refuse',
  'needs-plate': 'refuse',
  forgot: 'refuse',
};
import { loadSave, writeSave, type SaveData } from '@/save/save';
import { orderId, shiftOf, ticketFields, toOrderDefs } from '@/content/orders';
import { hud } from '@/ui/hud';
import { overlay, type MenuDish } from '@/ui/overlay';
import { clamp, distToRect, nearestIndex, overlaps } from '../layout';
import { CHEF_FRAME, customerOriginX, SOUS_FRAME } from './BootScene';

/** The chef's footprint on the floor (half extents, px). Position = feet point. */
const FEET = { hw: 14, hh: 6 };
/** How close the feet must be to a station's footprint to use it (px). */
const REACH = 30;
/** Footprints: one every STEP px of running, fading over PRINT_LIFE seconds (art: 4×2 px at 3×). */
const STEP = 34;
const PRINT_LIFE = 3.6;
/** Pause before a customer walks in after another has left or arrived (s). */
const NEXT_CUSTOMER_SEC = 0.9;
/** How far above his feet point the middle of the chef's body is, stage px. */
const CHEF_MIDDLE = 48;

/** Plates in a stack sit 3 art px apart (items are drawn at 2×). */
const STACK_STEP = 6;

/**
 * Sprite frames are 48×42 art px. In frames facing right/front the body is centred on art
 * x=16; in the mirrored ones (run_left, run_up, flipped carry) on x=32. Feet sit at the bottom.
 */
const ORIGIN_Y = 41 / 42;
const ORIGIN_X = { front: 16 / 48, mirrored: 32 / 48 };

/**
 * Texture keys by what an item refers to. The food part comes from the level's recipes
 * (`useRecipeSprites`): the dish, the chopped product `<product>_cut`, the plate with a base on it
 * `plate_<base>`.
 */
const DISH_SPRITES: Record<string, string> = {};
const CHOPPED_SPRITES: Record<string, string> = {};
/** What closed orders and chopping leave behind: drawn as rubbish, so it is obvious it can go. */
const LEFTOVER_SPRITES: Record<string, string> = { scroll: 'item-crumpled', bubble: 'item-bubble_flat', page: 'item-crumpled' };
const PLATE_SPRITES: Record<string, string> = { clean: 'item-plates_1', dirty: 'item-dirty_1' };
/** a dish put together without its plate: `<sprite>_bare` */
const ASSEMBLED_SPRITES: Record<string, string> = {};

function useRecipeSprites(recipes: Level['recipes']): void {
  for (const [id, r] of Object.entries(recipes)) {
    DISH_SPRITES[id] = `item-${r.sprite}`;
    for (const p of partsOf(r)) {
      CHOPPED_SPRITES[p] = `item-${p}_cut`;
      LEFTOVER_SPRITES[p] = 'item-scraps';
    }
    if (r.base) {
      PLATE_SPRITES[r.base] = `item-plate_${r.base}`;
      // a bigger dish is never put together without its plate
      if (!r.extra?.length) ASSEMBLED_SPRITES[id] = `item-${r.sprite}_bare`;
    }
  }
}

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
    case 'plate':
      // several dirty plates carried at once: the stack from the Items board
      if (item.ref === 'dirty' && (item.count ?? 1) > 1) return { key: 'item-dirty_3', alpha: 1 };
      return { key: PLATE_SPRITES[item.ref] ?? 'item-plate', alpha: 1 };
    case 'assembled':
      return { key: ASSEMBLED_SPRITES[item.ref] ?? `item-${item.ref}`, alpha: 1 };
    case 'card':
      return { key: 'item-card', alpha: 1 };
    case 'tray':
      return { key: 'item-tray', alpha: 1 };
    case 'recipe':
      return { key: 'item-recipe_page', alpha: 1 };
    case 'chopped':
      return { key: CHOPPED_SPRITES[item.ref] ?? `item-${item.ref}`, alpha: 1 };
    case 'leftover':
      return LEFTOVER_SPRITES[item.ref] ? { key: LEFTOVER_SPRITES[item.ref]!, alpha: 1 } : { key: `item-${item.ref}`, alpha: 0.45 };
    default:
      return { key: `item-${item.ref}`, alpha: 1 };
  }
}

/** What the marker says next to the E key. Controls and recipe steps only, never the lesson. */
const HINT_TEXT: Record<HintAction, string> = {
  read: key('прочитать билет'),
  ask: key('переспросить'),
  serve: key('отдать блюдо'),
  'take-dirty': key('забрать грязные тарелки'),
  take: key('взять продукт'),
  return: key('вернуть в ящик'),
  chop: key('нарезать'),
  'take-chopped': key('взять нарезку'),
  plate: key('выложить на тарелку'),
  'take-card': key('взять карточку'),
  'return-card': key('вернуть карточку'),
  'by-card': key('готовить по карточке'),
  put: key('положить на стол'),
  'pick-up': key('взять со стола'),
  'clear-away': key('взять старое'),
  cook: key('в кастрюлю'),
  'take-dish': key('налить в тарелку'),
  'take-plate': key('взять тарелку'),
  'return-plate': key('вернуть тарелку'),
  'to-sink': key('в мойку'),
  wash: key('помыть тарелку'),
  trash: key('выбросить'),
  sweep: key('смахнуть всё'),
  compact: key('оставить записку'),
  'take-ticket': key('взять билет'),
  'hand-over': key('отдать билет'),
  'take-back': key('забрать готовое'),
  'look-up': key('искать в архиве'),
};

const INK = 0x120a07;
const GOLD = 0xf5c86a;

function boxAt(c: Point, w: number, h: number): Rect {
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}
const cellFrame = (c: Point): Rect => boxAt(c, 90, 54);
const burnerFrame = (c: Point): Rect => boxAt(c, 60, 42);
const toolFrame = (c: Point): Rect => boxAt(c, 54, 60);
/** A stack of plates standing at c (the plate sits in the lower half of its sprite). */
const platesFrame = (c: Point): Rect => ({ x: c.x - 30, y: c.y - 16, w: 60, h: 40 });
/** A crate with the heap of produce above its footprint. */
const crateFrame = (s: Station): Rect => ({ x: s.rect.x, y: s.rect.y - 29, w: s.rect.w, h: s.rect.h + 29 });
/** A recipe card standing on the shelf (its sprite is centred at c). */
const shelfCardFrame = (c: Point): Rect => ({ x: c.x - 22, y: c.y - 22, w: 44, h: 50 });
/** Where the dish is drawn on a card sprite centred at (0, 0): in its picture frame, at half size. */
const CARD_DISH = { dx: -1, dy: -8 };

type HelperPlace = NonNullable<Station['helpers']>[number];
/** A helper's place at the pass: from where he puts things down to where he stands. */
const helperFrame = (h: HelperPlace): Rect => {
  const left = Math.min(h.x, h.spot.x) - 42;
  return { x: left, y: h.spot.y - 66, w: Math.max(h.x, h.spot.x) + 42 - left, h: 96 };
};
/** What each kind of helper brings out onto the pass. */
const RESULT_SPRITE: Record<HelperConfig['role'], string> = { cook: 'item-tray', find: 'item-scroll', plan: 'item-recipe_page' };

/** Window: the plates end is the right-hand part of the sill, from the plates spot on. */
function windowFrame(s: Station, index: number): Rect {
  const split = (s.slots?.[1]?.x ?? s.rect.x + s.rect.w) - 30;
  return index === 1 ? { ...s.rect, x: split, w: s.rect.x + s.rect.w - split } : { ...s.rect, w: split - s.rect.x };
}

interface Target {
  station: Station;
  /** table cell / burner / sink end / window end, when the station has several spots */
  index: number;
  /** what to outline on screen */
  frame: Rect;
}

type Facing = 'down' | 'up' | 'left' | 'right';

/** in: walking to the window · wait: can be served · react: happy/angry · out: walking away */
type CustomerPhase = 'in' | 'wait' | 'react' | 'out';

interface Customer {
  order: OrderDef;
  sprite: Phaser.GameObjects.Sprite;
  phase: CustomerPhase;
  /** which standing place at the window */
  spot: number;
  patience: Patience;
}

/**
 * The kitchen. Rendering and input only: every rule (what E does, when the table is full,
 * how slow the chef gets) lives in src/rules and is called from here.
 */
export class KitchenScene extends Phaser.Scene {
  private level!: Level;
  /** which shift of the level is being worked, from 1 */
  private shiftNo = 1;
  private shiftData!: Shift;
  /** the level's queue, or the shift's own when it is a busier one */
  private queue!: Level['queue'];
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
  /** The chalkboard's order list: drawn in the scene, so the chef walks in front of it. */
  private chalk?: Phaser.GameObjects.Graphics;
  private chalkIcons: Phaser.GameObjects.Image[] = [];

  private customerLayer!: Phaser.GameObjects.Container;
  /** customers at the window (or walking to / from it), by order id */
  private customers = new Map<string, Customer>();
  private nextCustomerIn = 0;
  /** seconds the customers at the window have gone without a newcomer */
  private sinceArrival = 0;
  private finished = false;

  private steps!: Phaser.GameObjects.Graphics;
  private prints: { x: number; y: number; age: number }[] = [];
  private sinceStep = 0;
  private stepSide = 1;

  private table?: Station;
  private stove?: Station;
  private window?: Station;
  private sink?: Station;
  private toolSlot?: Station;
  private solids: Station[] = [];

  private save!: SaveData;
  /** tools bought in the shop, in the order they stand in the kitchen */
  private tools: { id: string; x: number; y: number }[] = [];
  private timerOn = true;
  /** the player has pressed a key: the first customer's patience does not run before that */
  private started = false;
  private ledger: Ledger = emptyLedger();
  /** tickets the chef has read at least once (to tell "new" from "forgotten") */
  private readOnce = new Set<string>();

  /** Idle hints: seconds standing still / without getting anything done, and whether the marker is up. */
  private idleFor = 0;
  /** where the chef was when the current wait began */
  private idleAt: Point | null = null;
  /** knife marks over the products on the table that can be chopped */
  private knifeMarks: { image: Phaser.GameObjects.Image; y: number }[] = [];
  private stuckFor = 0;
  private hinting = false;

  /** What lies in each table cell on screen, and where it rests (for the chopping motion). */
  private cellImages: ({ image: Phaser.GameObjects.Image; y: number } | undefined)[] = [];

  /** Chopping or washing up in progress: the chef stands still until it is done. */
  private busy: { kind: 'chop' | 'wash' | 'recipe' | 'read'; slot: number; remaining: number; total: number } | null = null;
  /** what the kitchen purchases add up to (knife, plates, shoes, dishwasher, auto-note) */
  private boosts: Boosts = NO_BOOSTS;
  /** seconds since the dishwasher last finished a plate */
  private dishwasherFor = 0;
  /** something did not fit on the full table during this press of E (for the auto-note) */
  private noRoomNow = false;
  /** the knife was down on the last frame (one sound per stroke) */
  private lastBeat = false;
  /** the shelf of recipe cards, and whether the cards for it have been bought */
  private shelf?: Station;
  private shelfOpen = false;
  /** the pass to the back room and the helpers hired for it (shop id -> what he does and is called) */
  private backRoom?: Station;
  private hired: Record<string, HelperConfig & { name: string }> = {};
  private crew: Crew = {};
  private helperSprites = new Map<string, Phaser.GameObjects.Sprite>();
  /** the archive: the order book and the cookbooks */
  private archive?: Station;
  /** what piles up on the master's own table while he cooks, and what it is made of */
  private sousMess: Phaser.GameObjects.Image[] = [];
  private messKeys: string[] = [];

  constructor() {
    super('kitchen');
  }

  init(data?: { levelId?: string; shift?: number }): void {
    this.level = getLevel(data?.levelId ?? this.level?.id ?? 'level-1');
    // a restart (no data) stays on the same shift
    this.shiftNo = Math.min(Math.max(1, data?.shift ?? this.shiftNo ?? 1), this.level.shifts.length);
    this.shiftData = shiftOf(this.level, this.shiftNo);
    this.queue = this.shiftData.queue ?? this.level.queue;
    const find = (kind: Station['kind']) => this.level.stations.find((s) => s.kind === kind);
    this.table = find('table');
    this.stove = find('stove');
    this.window = find('window');
    this.sink = find('sink');
    this.toolSlot = find('upgrade-slot');
    this.shelf = find('shelf');
    this.backRoom = find('back-room');
    this.save = loadSave();
    this.shelfOpen = !!this.shelf && (!this.shelf.unlock || this.save.purchases.includes(this.shelf.unlock));
    this.archive = find('archive');
    const places = this.backRoom?.locked ? [] : (this.backRoom?.helpers ?? []);
    this.hired = Object.fromEntries(
      places.flatMap((p) => {
        const h = this.level.helpers?.[p.id];
        return h && this.save.purchases.includes(p.id) ? [[p.id, h]] : [];
      }),
    );
    this.crew = Object.fromEntries(Object.keys(this.hired).map((id) => [id, FREE]));
    this.helperSprites = new Map();
    this.sousMess = [];
    this.messKeys = [];
    this.tools = (this.toolSlot?.tools ?? []).filter((t) => this.save.purchases.includes(t.id));
    // The empty slot is just a mark on the floor; once a tool stands there it is a station.
    this.solids = this.level.stations.filter((s) => (s.kind !== 'upgrade-slot' || this.tools.length > 0) && (s.kind !== 'shelf' || this.shelfOpen));
    this.timerOn = this.level.timer.enabled && this.save.settings.timerEnabled;
    this.started = false;
    this.ledger = emptyLedger();
    this.readOnce = new Set();
    this.idleAt = null;
    this.idleFor = 0;
    this.stuckFor = 0;
    this.hinting = false;
    useRecipeSprites(this.level.recipes);
    this.boosts = boostsOf(upgradeEffects, this.save.purchases);
    this.dishwasherFor = 0;
    this.cfg = boostedConfig(
      {
        table: this.level.table,
        burners: this.stove?.burners?.length ?? 0,
        recipes: this.level.recipes,
        defaultChopSec: 2,
        defaultCookSec: this.stove?.cookSec ?? 10,
        plates: this.level.plates.count,
        washSec: this.level.plates.washSec,
      },
      this.boosts,
    );
    this.state = createKitchen(this.cfg);
    this.shift = startShift(toOrderDefs(this.level, this.shiftNo));
    this.customers = new Map();
    this.nextCustomerIn = NEXT_CUSTOMER_SEC;
    this.sinceArrival = 0;
    this.finished = false;
    this.prints = [];
    this.sinceStep = 0;
    this.pos = { ...this.level.chefStart };
    this.facing = 'down';
    this.busy = null;
    this.celebrating = false;
  }

  create(): void {
    audio.music(this.level.music ?? null);
    this.add.image(0, 0, this.level.background).setOrigin(0, 0);
    // Customers stand behind the window: between the background and the window frame layer.
    this.customerLayer = this.add.container(0, 0);
    // the helpers stand behind the pass like the customers behind the window; the master's own table is behind them
    if (Object.values(this.hired).some((h) => h.role === 'cook')) {
      this.sousMess = (this.backRoom?.desk ?? []).map((p) => this.add.image(p.x, p.y, 'item-scraps').setScale(0.5).setVisible(false));
      this.customerLayer.add(this.sousMess);
    }
    for (const place of this.backRoom?.helpers ?? []) {
      if (!this.hired[place.id]) continue;
      const sprite = this.add.sprite(place.x, place.y, place.id, 0).setOrigin(SOUS_FRAME.originX, 1);
      sprite.play(`${place.id}-idle`);
      this.helperSprites.set(place.id, sprite);
      this.customerLayer.add(sprite);
    }
    const front = this.level.windowFront;
    this.add.image(front.x, front.y, front.image).setOrigin(0, 0);

    if (this.level.orderBoard) {
      this.chalk = this.add.graphics();
      this.chalkIcons = Array.from({ length: this.queue.max }, () => this.add.image(0, 0, 'item-salad').setScale(0.5).setVisible(false));
    }
    this.steps = this.add.graphics();
    // The empty purchase spot shows a faint broom and lock; bought tools take their place.
    if (this.toolSlot && this.tools.length === 0 && this.textures.exists('slot-ghost')) {
      this.add.image(this.toolSlot.rect.x - 1, this.toolSlot.rect.y - 1, 'slot-ghost').setOrigin(0, 0);
    }
    for (const t of this.tools) this.add.image(t.x, t.y, `tool-${t.id}`);
    // the dishwasher stands in the sink unit's cupboard
    const basin = this.sink?.slots?.[1];
    if (this.boosts.autoWash && basin) this.add.image(basin.x, basin.y + 84, 'tool-dishwasher');
    this.items = this.add.container(0, 0);
    this.chef = this.add.sprite(this.pos.x, this.pos.y, 'chef', 0).setOrigin(ORIGIN_X.front, ORIGIN_Y);
    this.held = this.add.image(0, 0, 'item-tomato').setVisible(false);
    this.fx = this.add.graphics();

    if (new URLSearchParams(window.location.search).has('debug')) this.drawDebug();
    // Dev-only handle for scripted playthroughs and poking at state from the console.
    if (import.meta.env.DEV) (window as unknown as { __kitchen?: KitchenScene }).__kitchen = this;

    this.keys = this.input.keyboard!.addKeys('W,A,S,D,E') as typeof this.keys;
    const toolNames = this.tools.map((tool) => t(this.level.shop.find((i) => i.id === tool.id)?.title ?? tool.id)).join(' · ');
    hud.mount(this.level, {
      shift: { n: this.shiftNo, of: this.level.shifts.length, title: this.shiftData.title },
      coins: this.save.coins,
      labels: this.toolSlot && this.tools.length ? { [this.toolSlot.id]: toolNames } : {},
    });

    // The timer can be switched off in the pause menu: pick the setting up when play resumes.
    const onResume = (): void => {
      this.save = loadSave();
      this.timerOn = this.level.timer.enabled && this.save.settings.timerEnabled;
      this.refreshTickets();
    };
    this.events.on(Phaser.Scenes.Events.RESUME, onResume);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => this.events.off(Phaser.Scenes.Events.RESUME, onResume));

    this.redraw();
    this.refreshTickets();
  }

  // --- customers ----------------------------------------------------------

  private waiting(): Customer[] {
    return [...this.customers.values()].filter((c) => c.phase === 'wait');
  }

  private tickCustomers(dt: number): void {
    if (this.finished) return;
    const restart = (): void => {
      overlay.close();
      this.scene.restart();
    };
    if (this.customers.size === 0) {
      if (unhappyCount(this.shift) >= this.level.timer.failAtUnhappy) {
        this.finished = true;
        hud.setHint(null);
        audio.sfx('fail');
        overlay.openShiftFailed(unhappyCount(this.shift), restart);
        return;
      }
      if (isShiftOver(this.shift)) {
        this.finished = true;
        hud.setHint(null);
        this.closeShift();
        return;
      }
    }

    // A kitchen that keeps its customers waiting gets another one on top.
    if (this.timerOn && this.started && this.waiting().length > 0) {
      this.sinceArrival += dt;
      if (this.sinceArrival >= this.queue.nextAfterSec && openOrders(this.shift).length < this.queue.max) {
        this.shift = arrive(this.shift);
        this.sinceArrival = 0;
      }
    }

    this.nextCustomerIn -= dt;
    if (this.nextCustomerIn > 0) return;
    const spot = this.window?.customer;
    const order = openOrders(this.shift).find((o) => !this.customers.has(o.id));
    if (!spot || !order) return;
    const places = [spot.x, ...(spot.second !== undefined ? [spot.second] : [])];
    const taken = new Set([...this.customers.values()].map((c) => c.spot));
    const place = places.findIndex((_, i) => !taken.has(i));
    if (place === -1) return;

    this.nextCustomerIn = NEXT_CUSTOMER_SEC;
    // Whoever comes along (the dog) stands towards the middle of the window, not behind its frame.
    const mirrored = place > 0;
    const sprite = this.add
      .sprite(spot.enterFrom, spot.y, `customer-${order.customer}`)
      .setOrigin(customerOriginX(order.customer, mirrored), 1)
      .setFlipX(mirrored && customerOriginX(order.customer) !== 0.5);
    sprite.play(`${order.customer}-walk`);
    this.customerLayer.add(sprite);
    const data = this.shiftData.orders.find((o) => orderId(o) === order.id);
    const customer: Customer = {
      order,
      sprite,
      phase: 'in',
      spot: place,
      patience: startPatience(data?.patienceSec ?? this.level.timer.defaultPatienceSec),
    };
    this.customers.set(order.id, customer);
    this.tweens.add({
      targets: sprite,
      x: places[place],
      duration: 900,
      onComplete: () => {
        if (customer.phase !== 'in') return;
        customer.phase = 'wait';
        audio.sfx('bell');
        sprite.play(`${order.customer}-wait`);
        this.sinceArrival = 0;
        this.progress();
        this.refreshTickets();
      },
    });
  }

  /** Bank the shift's coins and open the shop. */
  private closeShift(): void {
    audio.sfx('fanfare');
    audio.music('shop');
    const key = shiftKey(this.level.id, this.shiftNo);
    const completedShifts = [...new Set([...this.save.completedShifts, key])];
    this.save = {
      ...this.save,
      coins: this.save.coins + ledgerTotal(this.ledger),
      completedShifts,
      // the level is done once every shift of it is
      completedLevels: this.level.shifts.every((_, i) => completedShifts.includes(shiftKey(this.level.id, i + 1)))
        ? [...new Set([...this.save.completedLevels, this.level.id])]
        : this.save.completedLevels,
      stars: { ...this.save.stars, [key]: bestStars(this.save.stars[key], starsFor(unhappyCount(this.shift))) },
    };
    writeSave(this.save);
    const customers = this.shift.orders.map((o, i) => ({ customer: o.customer, happy: this.shift.outcomes[i] === 'served' }));
    overlay.openShop(
      () => ({
        levelNumber: this.level.number,
        shift: this.shiftNo,
        shifts: this.level.shifts.length,
        ledger: this.ledger,
        customers,
        failAtUnhappy: this.level.timer.failAtUnhappy,
        wallet: this.save.coins,
        // a helper is sold once the shift that shows what he is for is over
        items: this.level.shop.filter((i) => (i.afterShift ?? 1) <= this.shiftNo),
        owned: this.save.purchases,
      }),
      {
        onBuy: (id) => {
          const item = this.level.shop.find((i) => i.id === id);
          if (!item || this.save.purchases.includes(id) || this.save.coins < item.price) return;
          this.save = { ...this.save, coins: this.save.coins - item.price, purchases: [...this.save.purchases, id] };
          audio.sfx('buy');
          writeSave(this.save);
        },
        onNext: () => this.showMap(),
      },
    );
  }

  /**
   * The map of levels: after the shop, or from the pause menu (then `onBack` returns there).
   * Picking a kitchen starts its shift.
   */
  showMap(onBack?: () => void): void {
    audio.music('shop');
    this.save = loadSave();
    const road = roadShifts();
    const built = builtShifts();
    const states = levelStates(road, built, this.save.completedShifts);
    const next = nextShift(road, built, this.save.completedShifts);
    overlay.openMap(
      {
        background: levelMap.background,
        nodes: levelMap.levels.map((l) => ({
          ...l,
          current: l.id === this.level.id,
          shifts: Array.from({ length: l.shifts }, (_, i) => {
            const key = shiftKey(l.id, i + 1);
            return { n: i + 1, state: states[key] ?? 'soon', stars: this.save.stars[key] ?? 0, done: this.save.completedShifts.includes(key), next: key === next };
          }),
        })),
      },
      {
        onWardrobe: () => openWardrobe(this, { onDone: () => this.showMap(onBack), onBack: () => this.showMap(onBack) }),
        onLanguage: () => pickLanguage(getLang(), () => this.showMap(onBack)),
        onPlay: (id, shift) => {
          overlay.close();
          this.scene.start('kitchen', { levelId: id, shift });
        },
        onBack,
      },
    );
  }

  /** Patience of every customer at the window runs down; when it is gone, so is the customer. */
  private tickPatience(dt: number): void {
    if (!this.timerOn || !this.started) return;
    for (const c of this.waiting()) {
      c.patience = tickPatience(c.patience, dt);
      hud.setPatience(c.order.id, fraction(c.patience));
      if (!isExpired(c.patience)) continue;

      const result = expireOrder(this.state, this.shift, c.order);
      if (result.event.type !== 'expired') continue;
      this.state = result.kitchen;
      this.shift = result.shift;
      this.pay(payoutForExpired(this.level.economy));
      audio.sfx('angry');
      hud.say(t('<b>Клиент не дождался.</b>'), this.pos, 2200);
      hud.setUnhappy(unhappyCount(this.shift));
      this.dismissCustomer(c.order, 'angry');
      this.returnUnneededCards();
      this.syncSous();
      this.redraw();
      this.progress();
    }
  }

  private pay(payout: Payout): void {
    const before = ledgerTotal(this.ledger);
    this.ledger = record(this.ledger, payout);
    const after = ledgerTotal(this.ledger);
    hud.setCoins(this.save.coins + after);
    // the sous-chef's fee shows as what it is, even before the shift has earned anything
    hud.popCoins(payout.fee ? -payout.fee : after - before);
  }

  /** The customer got an answer: react, then walk off and make room for the next one. */
  private dismissCustomer(order: OrderDef, mood: 'happy' | 'angry'): void {
    const c = this.customers.get(order.id);
    const spot = this.window?.customer;
    if (!c || !spot) return;
    c.phase = 'react';
    c.sprite.play(`${order.customer}-${mood}`);
    this.refreshTickets();
    this.time.delayedCall(1400, () => {
      c.phase = 'out';
      c.sprite.play(`${order.customer}-walk`);
      this.tweens.add({
        targets: c.sprite,
        x: spot.exitTo,
        duration: 800,
        onComplete: () => {
          c.sprite.destroy();
          this.customers.delete(order.id);
          this.nextCustomerIn = NEXT_CUSTOMER_SEC;
        },
      });
    });
  }

  /** The dishes ordered in this shift and how each is made, for the pause menu. */
  menu(): MenuDish[] {
    const ordered = new Set(this.shiftData.orders.flatMap((o) => [o.dish ?? o.clarified?.dish, ...(o.more ?? [])]));
    // a dish off the menu is not in the menu of the day
    return Object.entries(this.level.recipes)
      .filter(([id, r]) => ordered.has(id) && !r.hidden)
      .map(([, r]) => ({ title: r.title, sprite: r.sprite, recipe: recipeStrip(r) }));
  }

  /** Tickets of the customers at the window (blank until read) and the order list on the chalkboard. */
  private refreshTickets(): void {
    const views = this.waiting().flatMap((c) => {
      const data = this.shiftData.orders.find((o) => orderId(o) === c.order.id);
      if (!data) return [];
      // a ticket with the sous-chef is neither read nor forgotten: it is in the back room
      const withSous = inBackRoom(this.crew, this.shift, c.order);
      const unread = !remembers(this.state, c.order) && !withSous;
      if (!unread) this.readOnce.add(c.order.id);
      const clarified = isClarified(this.shift, c.order);
      const lookup = lookupFor(this.state, this.shift, this.level.recipes, c.order);
      // a dish off the menu shows nothing of itself until its recipe is on the table
      const dish = lookup?.kind === 'recipe' ? null : expectedDish(this.shift, c.order);
      const served = [...(this.shift.served[c.order.id] ?? [])];
      const banquet = isBanquet(c.order)
        ? dishesOf(this.shift, c.order).map((d) => {
            const i = served.indexOf(d);
            if (i !== -1) served.splice(i, 1);
            return { sprite: this.level.recipes[d]?.sprite ?? 'plate', done: i !== -1 };
          })
        : undefined;
      return [
        {
          id: c.order.id,
          customer: c.order.customer,
          unread,
          forgotten: unread && this.readOnce.has(c.order.id),
          vague: c.order.vague && !clarified,
          dishIcon: dish ? (this.level.recipes[dish]?.sprite ?? null) : null,
          recipe: dish && this.level.recipes[dish] ? recipeStrip(this.level.recipes[dish]!) : null,
          patience: this.timerOn ? fraction(c.patience) : null,
          banquet,
          withSous,
          stamp: lookup?.kind === 'recipe' ? t('РЕЦЕПТ В АРХИВЕ') : lookup?.kind === 'recall' ? t('В КНИГЕ ЗАКАЗОВ') : undefined,
          ...ticketFields(data, clarified),
        },
      ];
    });
    hud.setTickets(views);
  }

  update(_time: number, delta: number): void {
    const dt = delta / 1000;

    const before = this.state;
    this.state = tickKitchen(this.state, dt);
    if (before.burners.some((b, i) => b && b.remainingSec > 0 && this.state.burners[i]?.remainingSec === 0)) {
      // the pot is done
      audio.sfx('ding');
      this.redraw();
    }

    this.fx.clear();
    this.tickHelpers(dt);
    this.tickDishwasher(dt);
    this.drawOrderBoard();
    this.drawBurnerBars();
    this.tickCustomers(dt);
    this.drawPrints(dt);
    if (this.finished) return this.animate();
    this.tickPatience(dt);

    if (this.busy) {
      this.busy.remaining -= dt;
      this.moving = false;
      hud.setHint(null);
      // knife strokes: the product jumps in its cell
      const chopped = this.busy.kind === 'chop' ? this.cellImages[this.busy.slot] : undefined;
      if (chopped) chopped.image.y = chopped.y - (this.chopBeat() ? 3 : 0);
      // a knife stroke on every down beat, by hand or by the card
      const beat = this.chopBeat();
      if ((this.busy.kind === 'chop' || this.busy.kind === 'recipe') && beat && !this.lastBeat) audio.sfx('chop');
      this.lastBeat = beat;
      this.drawBar(this.pos.x, this.pos.y - CHEF_FRAME.height - 4, 1 - this.busy.remaining / this.busy.total, 0xfff6e0);
      if (this.busy.remaining <= 0) {
        const { kind, slot } = this.busy;
        if (kind === 'chop') this.state = finishChop(this.state, slot);
        else if (kind === 'recipe') this.state = finishRecipe(this.state, slot);
        else if (kind === 'wash') this.state = finishWash(this.state);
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

    // two-frame bob, in whole art pixels, like the hint arrow
    const bob = Math.floor(this.time.now / 280) % 2 === 0 ? 0 : 2;
    for (const m of this.knifeMarks) m.image.y = m.y - bob;

    const target = this.findTarget();
    // what is in the crate the chef is standing at
    const crate = target?.station.kind === 'pantry' ? target : undefined;
    // on the shelf only the card's title shows; the recipe itself is read when the card is out
    const card = target?.station.kind === 'shelf' ? this.shelf?.cards?.[target.index] : undefined;
    const raw = crate?.station.name ?? (card && cardOnShelf(this.state, this.cfg, card.dish) ? this.level.recipes[card.dish]?.title : undefined);
    const name = raw === undefined ? undefined : t(raw);
    const at = crate ?? (card ? target : undefined);
    hud.setName(name ?? null, at && { x: at.frame.x + at.frame.w / 2, y: at.frame.y - 8 });
    if (target) {
      const f = target.frame;
      this.fx.lineStyle(3, INK, 1).strokeRect(f.x - 2, f.y - 2, f.w + 4, f.h + 4);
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
    this.idleAt = null;
    this.idleFor = 0;
    this.stuckFor = 0;
    this.hinting = false;
  }

  /** The player just tried something that cannot work: show the marker now, not after a wait. */
  private lost(): void {
    this.hinting = true;
  }

  /**
   * A player who stands still (or runs around getting nowhere) for a while gets a marker
   * over the next station to use. It stays until that step, or any other, is done.
   */
  private tickHint(dt: number): void {
    // the exam: no markers at all
    if (this.shiftData.hints === false) return hud.setHint(null);
    const first = currentOrder(this.shift);
    const waiting = first !== undefined && this.customers.get(first.id)?.phase === 'wait';
    if (!waiting) return hud.setHint(null);

    // Shuffling about on the spot is still not knowing what to do: only really walking off
    // (further than idleRadius from where the waiting began) starts the wait over.
    const { idleSec, stuckSec, idleRadius } = this.level.hints;
    this.idleAt ??= { x: this.pos.x, y: this.pos.y };
    if (Math.hypot(this.pos.x - this.idleAt.x, this.pos.y - this.idleAt.y) > idleRadius) {
      this.idleAt = { x: this.pos.x, y: this.pos.y };
      this.idleFor = 0;
    } else {
      this.idleFor += dt;
    }
    this.stuckFor += dt;
    if (this.idleFor >= idleSec || this.stuckFor >= stuckSec) this.hinting = true;
    if (!this.hinting) return hud.setHint(null);

    const hint = nextStep(this.state, this.shift, this.cfg, { customerWaiting: waiting, tools: this.toolIds(), helpers: this.hired, crew: this.crew });
    const f = hint && this.hintFrame(hint);
    if (!hint || !f) return hud.setHint(null);

    // two-frame bob, in whole art pixels
    const lift = Math.floor(this.time.now / 280) % 2 === 0 ? 0 : 6;
    // at the customers' end of the window the arrow stands at the left end of the sill, clear of their faces
    const beside = hint.station === 'window' && hint.spot !== 'plates';
    const x = Math.round(beside ? f.x + 22 : f.x + f.w / 2);
    const tip = Math.round(f.y) - 9 - lift;
    this.fx.lineStyle(3, INK, 1).strokeRect(f.x - 5, f.y - 5, f.w + 10, f.h + 10);
    this.fx.lineStyle(3, GOLD, 1).strokeRect(f.x - 2, f.y - 2, f.w + 4, f.h + 4);
    this.drawArrow(x, tip);
    hud.setHint(t(HINT_TEXT[hint.action]), { x: beside ? x - 80 : x, y: tip - 21 - 8 });
  }

  /** What to outline for a hint, in stage px. */
  private hintFrame(hint: Hint): Rect | undefined {
    switch (hint.station) {
      case 'window': {
        if (!this.window) return undefined;
        if (hint.spot === 'plates') return windowFrame(this.window, 1);
        return windowFrame(this.window, 0);
      }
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
      case 'sink': {
        const c = this.sink?.slots?.[hint.spot === 'basin' ? 1 : 0];
        return c && platesFrame(c);
      }
      case 'tool': {
        const t = this.tools.find((tool) => tool.id === hint.tool);
        return t && toolFrame(t);
      }
      case 'shelf': {
        const c = this.shelf?.cards?.find((card) => card.dish === hint.item);
        return c && shelfCardFrame(c);
      }
      case 'back-room': {
        const place = this.backRoom?.helpers?.find((h) => h.id === hint.helper);
        return place && helperFrame(place);
      }
      case 'archive':
        return this.archive?.rect;
    }
  }

  /** Pixel arrow pointing down at (x, tip): 7×7 art px at 3×, gold with an ink outline. */
  private drawArrow(x: number, tip: number): void {
    const u = 3;
    // half width in art px, row by row from the tip upwards: the head, then the shaft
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
    const step = this.level.chef.speed * this.boosts.speedMul * speedMultiplier(tableOf(this.state), this.cfg.table) * dt;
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

    // making a dish by the card looks like chopping
    const busyAnim = this.busy?.kind === 'recipe' ? 'chop' : this.busy?.kind;
    if (busyAnim && this.anims.exists(busyAnim)) {
      key = busyAnim;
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
      if (s.locked || (s.kind === 'back-room' && Object.keys(this.hired).length === 0)) continue;
      const d = distToRect(this.pos, s.rect);
      if (d <= bestD) {
        bestD = d;
        best = s;
      }
    }
    if (!best) return undefined;

    if (best.kind === 'table' && best.slots?.length) {
      const index = nearestIndex(this.pos, best.slots);
      return { station: best, index, frame: cellFrame(best.slots[index]!) };
    }
    if (best.kind === 'stove' && best.burners?.length) {
      const index = nearestIndex(this.pos, best.burners);
      return { station: best, index, frame: burnerFrame(best.burners[index]!) };
    }
    if (best.kind === 'pantry') return { station: best, index: 0, frame: crateFrame(best) };
    if (best.kind === 'shelf' && best.cards?.length) {
      const index = nearestIndex(this.pos, best.cards.map((c) => ({ x: c.x, y: this.pos.y })));
      return { station: best, index, frame: shelfCardFrame(best.cards[index]!) };
    }
    if (best.kind === 'upgrade-slot') {
      const index = nearestIndex(this.pos, this.tools);
      return { station: best, index, frame: toolFrame(this.tools[index]!) };
    }
    if (best.kind === 'sink' && best.slots?.length === 2) {
      // Whichever the chef stands level with: his middle is CHEF_MIDDLE above his feet, and the
      // rack is above the basin. Level with the basin or anywhere lower is the basin.
      const index = this.pos.y - CHEF_MIDDLE < (best.slots[0]!.y + best.slots[1]!.y) / 2 ? 0 : 1;
      return { station: best, index, frame: platesFrame(best.slots[index]!) };
    }
    if (best.kind === 'back-room' && best.helpers) {
      // the helper the chef stands in front of, of those hired
      const hired = best.helpers.map((h, i) => ({ h, i })).filter(({ h }) => this.hired[h.id]);
      const pick = hired[nearestIndex(this.pos, hired.map(({ h }) => ({ x: h.x, y: this.pos.y })))]!;
      return { station: best, index: pick.i, frame: helperFrame(pick.h) };
    }
    if (best.kind === 'window') {
      const split = best.slots?.[1] ? best.slots[1].x - 30 : Infinity;
      const index = this.pos.x >= split ? 1 : 0;
      return { station: best, index, frame: windowFrame(best, index) };
    }
    return { station: best, index: 0, frame: best.rect };
  }

  private interact(target: Target, again = true): void {
    const before = { state: this.state, shift: this.shift };
    this.noRoomNow = false;
    if (target.station.kind === 'window') {
      this.useWindow(target.index);
    } else if (target.station.kind === 'back-room') {
      this.usePass(target.index);
    } else if (target.station.kind === 'archive') {
      this.useArchive();
    } else {
      const result = this.apply(target);
      if (result.event.type === 'swept' || result.event.type === 'compacted') this.sweepAway(result.state);
      this.state = result.state;
      this.react(result.event);
    }
    // the table was full and the auto-note is there: it writes itself, and the press goes again
    if (this.noRoomNow && again && this.writeNoteItself()) return this.interact(target, false);
    if (this.state !== before.state || this.shift !== before.shift || this.busy) this.progress();
    this.redraw();
    this.refreshTickets();
  }

  /**
   * The window is two things: customers (read, ask, serve) and, at its right end, the plates
   * they leave behind. With nothing to read or ask, empty hands pick a plate up from anywhere.
   */
  private useWindow(index: number): void {
    const freeHands = this.state.hand === null;
    const plates = this.state.plates.sill > 0;
    if (freeHands && plates && index === 1) {
      this.state = takeFromSill(this.state).state;
      audio.sfx('plate');
      return;
    }
    // Nobody at the window (or the customer is still walking): nothing to read or hand over.
    if (this.waiting().length > 0) {
      const result = useOrderWindow(this.state, this.shift, Math.random());
      if (result.event.type !== 'none') {
        this.state = result.kitchen;
        this.shift = result.shift;
        this.reactToOrder(result.event);
        return;
      }
    }
    if (freeHands && plates) this.state = takeFromSill(this.state).state;
  }

  /** Broom / note: whatever leaves the table slides off and fades instead of just vanishing. */
  private sweepAway(after: KitchenState): void {
    this.state.cells.forEach((item, i) => {
      const p = this.table?.slots?.[i];
      const kept = after.cells[i];
      if (!item || !p || (kept && kept.kind === item.kind && kept.ref === item.ref)) return;
      const { key, alpha } = spriteFor(item);
      const ghost = this.add.image(p.x, p.y, key).setAlpha(alpha);
      this.tweens.add({ targets: ghost, x: p.x + 36, alpha: 0, duration: 360, ease: 'Stepped', easeParams: [6], onComplete: () => ghost.destroy() });
    });
  }

  private reactToOrder(event: OrderEvent): void {
    const sound = ORDER_SOUNDS[event.type];
    if (sound) audio.sfx(sound);
    switch (event.type) {
      case 'full':
        if (this.noRoom()) break;
        hud.say(t('<b>Стол полон.</b> Билет некуда положить.'), this.pos);
        this.shake();
        this.lost();
        break;
      case 'needs-plate':
        hud.say(t('Без тарелки не отдают. <b>Нужна тарелка.</b>'), this.pos, 2400);
        this.shake();
        this.lost();
        break;
      case 'forgot':
        hud.say(t('Шеф не помнит заказ. Прочитай билет у окна.'), this.pos);
        this.shake();
        this.lost();
        break;
      case 'ask-book':
        hud.say(t('«Не помню, что брал. <b>Посмотрите в книге заказов</b>».'), this.pos, 2400);
        this.lost();
        break;
      case 'wrong-dish':
        hud.say(t('Клиент заказывал другое.'), this.pos, 1600);
        this.shake();
        break;
      case 'served-part':
        // one dish of a banquet: paid for now, the customer waits for the rest
        this.pay(payoutForPart(this.level.economy));
        hud.say(t('Банкет: ещё <b>{n}</b>.', { n: event.left }), this.pos, 1400);
        this.returnUnneededCards();
        break;
      case 'served': {
        // Tip by the patience left; with the timer off there is no pressure and no tip.
        const patience = this.customers.get(event.order.id)?.patience;
        this.pay(payoutForDelivered(this.timerOn && patience ? patience : { totalSec: 1, remainingSec: 0 }, this.level.economy, event.dishes));
        // Coins fly off the pan.
        this.celebrating = true;
        this.chef.once(Phaser.Animations.Events.ANIMATION_COMPLETE_KEY + 'tips', () => (this.celebrating = false));
        this.dismissCustomer(event.order, 'happy');
        this.returnUnneededCards();
        this.syncSous();
        break;
      }
      case 'rejected':
        hud.say(t('<b>«Не то!»</b> Расплывчатый заказ стоило уточнить.'), this.pos, 2600);
        hud.setUnhappy(unhappyCount(this.shift));
        this.dismissCustomer(event.order, 'angry');
        this.returnUnneededCards();
        this.syncSous();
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
      case 'sink':
        return useSink(this.state, this.cfg, target.index === 1 ? 'basin' : 'rack');
      case 'trash':
        return useTrash(this.state);
      case 'shelf': {
        const dish = target.station.cards?.[target.index]?.dish;
        return dish ? useShelf(this.state, this.cfg, dish) : { state: this.state, event: { type: 'none' } };
      }
      case 'upgrade-slot': {
        const tool = this.tools[target.index]?.id;
        if (tool === 'broom') return useBroom(this.state);
        if (tool === 'note') return useNote(this.state, openOrders(this.shift).map((o) => o.id));
        return { state: this.state, event: { type: 'none' } };
      }
      default:
        return { state: this.state, event: { type: 'none' } };
    }
  }

  /** Something that cannot work: say why, and put the marker up at once. */
  private refuse(html: string, ms = 2400): void {
    audio.sfx('refuse');
    hud.say(html, this.pos, ms);
    this.shake();
    this.lost();
  }

  // --- automations ---------------------------------------------------------

  /** The table is full. With the auto-note it is not the player's problem: true = it will write itself. */
  private noRoom(): boolean {
    if (!this.boosts.autoNote || !this.tools.some((t) => t.id === 'note')) return false;
    this.noRoomNow = true;
    return true;
  }

  /** The auto-note (auto-compact): the table is folded into one note, as the note tool would. */
  private writeNoteItself(): boolean {
    const r = useNote(this.state, openOrders(this.shift).map((o) => o.id));
    if (r.event.type !== 'compacted') return false;
    this.sweepAway(r.state);
    this.state = r.state;
    audio.sfx('scribble');
    hud.say(t('Стол был полон: <b>записка написалась сама.</b>'), this.pos, 2000);
    return true;
  }

  /** The dishwasher (a hook): every few seconds one plate the customers left comes back clean. */
  private tickDishwasher(dt: number): void {
    if (!this.boosts.autoWash) return;
    const { sill, dirty } = this.state.plates;
    if (sill + dirty === 0) {
      this.dishwasherFor = 0;
      return;
    }
    this.dishwasherFor += dt;
    if (this.dishwasherFor < this.cfg.washSec * 2) return;
    this.dishwasherFor = 0;
    this.state = washByItself(this.state);
    audio.sfx('plate');
    this.redraw();
  }

  // --- the back room and the archive --------------------------------------

  /** E at a helper's place at the pass: hand him a read ticket, or take what he has brought out. */
  private usePass(index: number): void {
    const id = this.backRoom?.helpers?.[index]?.id;
    const me = id ? this.hired[id] : undefined;
    if (!id || !me) return;
    const r = useBackRoom(this.state, this.shift, this.crew, id, this.hired, this.level.recipes);
    this.state = r.kitchen;
    this.shift = r.shift;
    this.crew = r.crew;
    const sprite = this.helperSprites.get(id);
    switch (r.event.type) {
      case 'handed': {
        this.pay(payoutForSous(r.event.fee));
        if (me.role === 'cook') {
          const parts = dishesOf(this.shift, r.event.order).flatMap((d) => {
            const recipe = this.level.recipes[d];
            return recipe ? partsOf(recipe) : [];
          });
          this.messKeys = parts.map((p) => CHOPPED_SPRITES[p] ?? 'item-scraps');
        }
        sprite?.play(`${id}-work`);
        audio.sfx('whoosh');
        hud.say(t('{name} взял заказ.', { name: t(me.name) }), this.pos, 1400);
        break;
      }
      case 'busy':
        this.refuse(t('{name} занят. <b>Он берёт один заказ за раз.</b>', { name: t(me.name) }));
        break;
      case 'vague':
        this.refuse(t('{name} не угадывает. <b>Сначала уточни заказ.</b>', { name: t(me.name) }));
        break;
      case 'not-mine':
        this.refuse(
          r.event.role === 'find'
            ? t('Разведчик только ищет. <b>Ему отдают «как в прошлый раз».</b>')
            : t('Планировщик только разбирает рецепты. <b>Ему отдают блюдо не из меню.</b>'),
          2600,
        );
        break;
      case 'not-ready':
        hud.say(t('{name} ещё работает.', { name: t(me.name) }), this.pos, 1200);
        break;
      case 'full':
        if (!this.noRoom()) this.refuse(t('<b>Стол полон.</b> Принесённое некуда положить.'));
        break;
      case 'taken':
        audio.sfx(me.role === 'cook' ? 'plate' : 'paper');
        // the master wipes his table for the next order
        if (me.role === 'cook') this.showMess(0);
        sprite?.play(`${id}-idle`);
        break;
      default:
        if (this.crew[id]?.status === 'free') this.refuse(t('{name} ждёт билет. <b>Возьми его со стола.</b>', { name: t(me.name) }), 2000);
        break;
    }
  }

  /** E at the archive: the chef reads the order book or the cookbooks himself, and it all lands on his table. */
  private useArchive(): void {
    const r = useArchive(this.state, this.shift, this.level.recipes);
    this.state = r.kitchen;
    this.shift = r.shift;
    switch (r.event.type) {
      case 'found': {
        audio.sfx('pages');
        // the chef stands leafing through it: the time he spends here is the scout's, if he had one
        const sec = this.archive?.readSec ?? 0;
        if (sec > 0) this.busy = { kind: 'read', slot: -1, remaining: sec, total: sec };
        hud.say(r.event.lookup.kind === 'recall' ? t('Нашёл в книге заказов.') : t('Нашёл рецепт.'), this.pos, 1400);
        break;
      }
      case 'full':
        if (!this.noRoom()) this.refuse(t('<b>Стол полон.</b> Прочитанное некуда положить.'));
        break;
      default:
        hud.say(t('В архиве сейчас нечего искать.'), this.pos, 1400);
        break;
    }
  }

  /** They work while the chef runs about; the master's mess piles up on his own table. */
  private tickHelpers(dt: number): void {
    if (!Object.values(this.crew).some((h) => h.status === 'working')) return;
    const before = this.crew;
    this.crew = tickCrew(this.crew, dt);
    let changed = false;
    for (const [id, h] of Object.entries(this.crew)) {
      const sprite = this.helperSprites.get(id);
      if (h.status === 'ready' && before[id]?.status === 'working') {
        // out he comes with it over his head, and it stands on the pass
        sprite?.play(`${id}-return`);
        audio.sfx('bell');
        sprite?.once(Phaser.Animations.Events.ANIMATION_COMPLETE_KEY + `${id}-return`, () => {
          if (this.crew[id]?.status !== 'working') sprite.play(`${id}-idle`);
        });
        changed = true;
      }
      if (h.status !== 'working') continue;
      const done = 1 - h.remainingSec / h.totalSec;
      if (this.hired[id]?.role === 'cook') this.showMess(Math.ceil(done * this.sousMess.length));
      if (sprite) this.drawBar(sprite.x, sprite.y - 100, done, 0xf2c230);
    }
    if (changed) this.redraw();
  }

  /** The first n things on the master's table. */
  private showMess(n: number): void {
    this.sousMess.forEach((image, i) => {
      const on = i < n && this.messKeys.length > 0;
      if (on) image.setTexture(this.messKeys[i % this.messKeys.length]!);
      image.setVisible(on);
    });
  }

  /** A customer whose order was in the back room has gone: that work is thrown out. */
  private syncSous(): void {
    const next = dropLeftOrders(this.crew, this.shift);
    if (next === this.crew) return;
    for (const [id, h] of Object.entries(next)) {
      if (h.status !== 'free' || this.crew[id]?.status === 'free') continue;
      if (this.hired[id]?.role === 'cook') this.showMess(0);
      this.helperSprites.get(id)?.play(`${id}-idle`);
    }
    this.crew = next;
    this.redraw();
  }

  private react(event: KitchenEvent): void {
    const sound = KITCHEN_SOUNDS[event.type];
    if (sound) audio.sfx(sound);
    const refuse = (html: string, ms = 2400): void => this.refuse(html, ms);
    switch (event.type) {
      case 'chop-start':
        this.busy = { kind: 'chop', slot: event.slot, remaining: event.sec, total: event.sec };
        break;
      case 'wash-start':
        this.busy = { kind: 'wash', slot: -1, remaining: event.sec, total: event.sec };
        break;
      case 'recipe-start':
        this.busy = { kind: 'recipe', slot: event.slot, remaining: event.sec, total: event.sec };
        break;
      case 'card-returned':
        hud.say(t('Карточка вернулась на полку.'), this.pos, 1200);
        break;
      case 'full':
        if (!this.noRoom()) refuse(t('<b>Стол полон.</b> Положить некуда, а старое мешает.'), 2200);
        break;
      case 'not-ready':
        hud.say(t('Ещё готовится.'), this.pos, 1200);
        break;
      case 'burners-busy':
        hud.say(t('Обе конфорки заняты.'), this.pos, 1500);
        this.shake();
        break;
      case 'no-recipe':
        this.shake();
        break;
      case 'needs-chop':
        refuse(t('Целиком не варят. <b>Сначала нарежь на столе.</b>'));
        break;
      case 'needs-base':
        {
          // the base by the name on its crate: "Хлеб", "Блины"
          const base = this.level.stations.find((s) => s.kind === 'pantry' && s.item === event.base)?.name ?? event.base;
          refuse(t('На пустую тарелку это не кладут. <b>Сначала {base}.</b>', { base: t(base).toLowerCase() }));
        }
        break;
      case 'needs-plate':
        refuse(t('Суп в руках не унести. <b>Нужна тарелка.</b>'));
        break;
      case 'no-plates':
        refuse(t('Чистых тарелок нет. <b>Помой грязные.</b>'));
        break;
      case 'keep-plate':
        hud.say(t('Тарелки не выбрасывают: их моют.'), this.pos, 1800);
        this.shake();
        break;
      default:
        break;
    }
  }

  /** Two strokes a second while chopping; true on the down stroke. */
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

  /** An item lying at p. Tall sprites (24×30 art) carry 4 px of headroom, so they are nudged up. */
  private place(item: Item, p: Point): Phaser.GameObjects.Image {
    const { key, alpha } = spriteFor(item);
    const tall = this.textures.get(key).getSourceImage().height > 48;
    const image = this.add.image(p.x, p.y - (tall ? 4 : 0), key).setAlpha(alpha);
    this.items.add(image);
    return image;
  }

  /** The dish a recipe card is for, drawn in its picture frame (the card's sprite centred at x, y). */
  private cardDish(dish: string, x: number, y: number): void {
    const key = DISH_SPRITES[dish];
    if (key) this.items.add(this.add.image(x + CARD_DISH.dx, y + CARD_DISH.dy, key).setScale(0.5));
  }

  /** Tools the hints may point at: the ones standing in the kitchen, the recipe cards and the helpers once bought. */
  private toolIds(): string[] {
    const ids = this.tools.map((t) => t.id);
    if (this.shelfOpen && this.shelf?.unlock) ids.push(this.shelf.unlock);
    return [...ids, ...Object.keys(this.hired)];
  }

  /** A card lies on the table only while somebody at the window still wants its dish. */
  private returnUnneededCards(): void {
    const wanted = wantedDishes(this.shift);
    // a vague order may still turn out to want any of them
    if (!wanted) return;
    this.state = returnCards(this.state, wanted);
  }

  /** n plates stacked at p, the lowest first. */
  private stack(n: number, key: string, p: Point): void {
    for (let i = 0; i < n; i++) this.items.add(this.add.image(p.x, p.y - i * STACK_STEP, key));
  }

  private redraw(): void {
    this.items.removeAll(true);
    this.cellImages = [];
    this.knifeMarks = [];

    this.state.cells.forEach((item, i) => {
      const p = this.table?.slots?.[i];
      if (!item || !p) return;
      const image = this.place(item, p);
      this.cellImages[i] = { image, y: image.y };
      if (item.kind === 'card') this.cardDish(item.ref, image.x, image.y);
      // there is no knife to fetch: a product lying on the table is chopped right there
      if (item.kind === 'ingredient' && isChoppable(this.cfg, item.ref) && this.busy?.slot !== i) {
        const mark = this.add.image(p.x + 26, p.y - 20, 'mark-knife');
        this.items.add(mark);
        this.knifeMarks.push({ image: mark, y: mark.y });
      }
    });

    this.state.burners.forEach((b, i) => {
      const p = this.stove?.burners?.[i];
      if (!p) return;
      // a pot always stands on the burner: empty until something is put in
      const key = !b ? 'item-pot_empty' : b.remainingSec > 0 ? 'item-pot_boil' : 'item-pot_done';
      this.items.add(this.add.image(p.x, p.y + 8, key));
      // two soups look alike in the pot: what went in is shown above it
      if (b) this.items.add(this.add.image(p.x, p.y - 34, `item-${b.ref}`).setScale(0.5));
    });

    // the cards still on the shelf: only their titles are "loaded" until one is taken
    if (this.shelfOpen) {
      for (const c of this.shelf?.cards ?? []) {
        if (!cardOnShelf(this.state, this.cfg, c.dish)) continue;
        this.items.add(this.add.image(c.x, c.y, 'item-card'));
        this.cardDish(c.dish, c.x, c.y);
      }
    }

    const [rack, basin] = this.sink?.slots ?? [];
    if (rack) this.stack(this.state.plates.clean, PLATE_SPRITES.clean!, rack);
    if (basin) this.stack(this.state.plates.dirty, PLATE_SPRITES.dirty!, basin);
    const sill = this.window?.slots?.[1];
    if (sill) this.stack(this.state.plates.sill, PLATE_SPRITES.dirty!, sill);

    // what the helpers have brought out, waiting on the pass: the master's tray, the scout's answer, the planner's recipe
    for (const place of this.backRoom?.helpers ?? []) {
      const role = this.hired[place.id]?.role;
      if (!role || this.crew[place.id]?.status !== 'ready') continue;
      const image = this.add.image(place.spot.x, place.spot.y - 4, RESULT_SPRITE[role]);
      this.items.add(image);
    }

    if (this.state.hand) {
      const { key, alpha } = spriteFor(this.state.hand);
      this.held.setTexture(key).setAlpha(alpha).setScale(0.5).setOrigin(0.5, 1).setVisible(true);
    } else {
      this.held.setVisible(false);
    }

    const table = tableOf(this.state);
    hud.setTable(used(table), this.cfg.table.capacity, status(table, this.cfg.table));
  }

  /**
   * The chalkboard on the wall lists the open orders: the dish (a question mark until the
   * ticket is read and clear) and a chalk bar of the customer's patience.
   */
  private drawOrderBoard(): void {
    const b = this.level.orderBoard;
    if (!b || !this.chalk) return;
    const CHALK = 0xcdc9bd;
    const u = 3;
    this.chalk.clear();
    // cover the lines painted in the art
    this.chalk.fillStyle(0x2f3b33, 1).fillRect(b.x, b.y, b.w, b.h);
    const rows = this.waiting();
    const rowH = 27;
    const top = b.y + Math.round((b.h - rows.length * rowH) / 2);
    this.chalkIcons.forEach((icon, i) => {
      const c = rows[i];
      const y = top + i * rowH;
      // a dish off the menu stays a question mark until its recipe is on the table
      const secret = c && lookupFor(this.state, this.shift, this.level.recipes, c.order)?.kind === 'recipe';
      const dish = c && !secret && remembers(this.state, c.order) ? expectedDish(this.shift, c.order) : null;
      // an order the master is cooking shows as the tray it will come back on
      const cooking = c && Object.entries(this.crew).some(([id, h]) => h.status !== 'free' && h.order === c.order.id && this.hired[id]?.role === 'cook');
      const key = cooking ? 'item-tray' : dish ? DISH_SPRITES[dish] : undefined;
      icon.setVisible(Boolean(c && key));
      if (!c) return;
      if (key) {
        // 24×30 at 1×, the plate sits in the lower part of the sprite
        icon.setTexture(key).setPosition(b.x + 24, y + 9);
      } else {
        // a 5×7 question mark in chalk
        const q = ['.###.', '#...#', '....#', '..##.', '..#..', '.....', '..#..'];
        this.chalk!.fillStyle(CHALK, 1);
        q.forEach((line, r) => [...line].forEach((ch, col) => ch === '#' && this.chalk!.fillRect(b.x + 16 + col * u, y + 3 + r * u, u, u)));
      }
      const barX = b.x + 45;
      const barW = b.w - 45 - 9;
      const left = this.timerOn ? fraction(c.patience) : 1;
      this.chalk!.fillStyle(0x46544b, 1).fillRect(barX, y + 11, barW, 6);
      this.chalk!.fillStyle(left > 0.5 ? CHALK : left > 0.25 ? 0xf2c230 : 0xff7a63, 1).fillRect(barX, y + 11, Math.round((barW * left) / u) * u, 6);
    });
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
    this.fx.fillStyle(INK, 1).fillRect(left - 3, top - 3, w + 6, h + 6);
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
