import { z } from 'zod';

/**
 * All geometry is in stage pixels (1280×800), measured against the background art.
 * A character's position is its feet point (centre of the shadow).
 */

export const PointSchema = z.object({ x: z.number(), y: z.number() });

export const RectSchema = z.object({
  x: z.number().nonnegative(),
  y: z.number().nonnegative(),
  w: z.number().positive(),
  h: z.number().positive(),
});

export const StationKind = z.enum(['window', 'pantry', 'table', 'stove', 'trash', 'sink', 'upgrade-slot', 'back-room', 'shelf', 'archive']);

export const StationSchema = z.object({
  id: z.string(),
  kind: StationKind,
  /** Footprint on the floor: blocks the chef and is what he has to stand next to. */
  rect: RectSchema,
  /** pantry crate: the product it holds */
  item: z.string().optional(),
  /** pantry crate: what is in it, shown above the crate when the chef stands next to it */
  name: z.string().optional(),
  /**
   * Where things lie on the station (centre of the sprite):
   * table: each cell · sink: [rack with clean plates, basin with dirty ones]
   * · window: [customers' end, the end of the sill where eaten-from plates come back]
   */
  slots: z.array(PointSchema).optional(),
  /** stove: centre of each burner */
  burners: z.array(PointSchema).optional(),
  cookSec: z.number().positive().optional(),
  /** archive: seconds the chef stands leafing through it before he finds what he needs */
  readSec: z.number().positive().optional(),
  locked: z.boolean().optional(),
  label: z.object({ text: z.string(), x: z.number(), y: z.number(), small: z.boolean().optional() }).optional(),
  /** window: where a customer stands (feet point; `second`: x of the second one) and the x they walk in from / out to */
  customer: z.object({ x: z.number(), y: z.number(), second: z.number().optional(), enterFrom: z.number(), exitTo: z.number() }).optional(),
  /** upgrade slot: where each tool from the shop stands once bought (centre of its sprite) */
  tools: z.array(z.object({ id: z.string(), x: z.number(), y: z.number() })).optional(),
  /** table: where the capacity meter sits */
  meter: PointSchema.optional(),
  /** shelf of recipe cards: where each card stands (centre of its sprite) and which dish it is for */
  cards: z.array(z.object({ dish: z.string(), x: z.number(), y: z.number() })).optional(),
  /** the shop item that has to be bought before the station works (the shelf: the recipe cards) */
  unlock: z.string().optional(),
  /**
   * back room: the helpers' places behind the pass, left to right. `id` is the shop item that hires
   * him (and his entry in the level's `helpers`), `x, y` his feet point, `spot` where what he brings
   * out stands on the pass.
   */
  helpers: z.array(z.object({ id: z.string(), x: z.number(), y: z.number(), spot: PointSchema })).optional(),
  /** back room: the cells of the master's own table, where his mess piles up while he cooks */
  desk: z.array(PointSchema).optional(),
});

export const OrderSchema = z.object({
  tick: z.number().int().positive(),
  customer: z.string(),
  /** recipe id; null when the ticket is vague */
  dish: z.string().nullable(),
  vague: z.boolean(),
  acceptAnyChance: z.number().min(0).max(1).optional(),
  patienceSec: z.number().positive(),
  /** the ticket's three fields: КТО / ЧТО / КАК. A missing field is shown as "???" */
  who: z.string().optional(),
  what: z.string(),
  how: z.string().optional(),
  /** vague ticket: what the customer answers when asked again */
  clarified: z.object({ dish: z.string(), who: z.string(), what: z.string(), how: z.string() }).optional(),
  /** a banquet: more dishes on the same ticket, after `dish` */
  more: z.array(z.string()).min(1).optional(),
  /** a vague ticket that says "the same as last time": the answer is in the order book, not with the customer */
  recall: z.boolean().optional(),
});

export const QueueSchema = z.object({
  /** how many customers can stand at the window at once */
  max: z.number().int().positive(),
  /** a customer left waiting this long is joined by the next one */
  nextAfterSec: z.number().positive(),
});

export const LevelSchema = z.object({
  id: z.string(),
  title: z.string(),
  number: z.number().int().positive(),
  subtitle: z.string().optional(),
  stage: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** texture key of the background image: assets/<background>.png */
  background: z.string(),
  /** the tune of this kitchen (a track of content/audio/music.json) */
  music: z.string().optional(),
  /** the window frame drawn over the customers: assets/<image>.png, its top left corner in stage px */
  windowFront: z.object({ image: z.string(), x: z.number(), y: z.number() }),
  /** walkable area */
  floor: RectSchema,
  /** the chalkboard on the wall (its dark inside): the open orders are listed there */
  orderBoard: RectSchema.optional(),
  chefStart: PointSchema,
  chef: z.object({
    /** run speed with a tidy table, px/s */
    speed: z.number().positive(),
  }),
  table: z.object({
    capacity: z.number().int().positive(),
    warnAt: z.number().int().nonnegative(),
    warnSlowdown: z.number().min(0).max(1),
    fullSlowdown: z.number().min(0).max(1),
  }),
  timer: z.object({
    enabled: z.boolean(),
    defaultPatienceSec: z.number().positive(),
    failAtUnhappy: z.number().int().positive(),
  }),
  plates: z.object({
    /** how many plates the kitchen owns; dirty ones have to be washed to be used again */
    count: z.number().int().positive(),
    washSec: z.number().positive(),
  }),
  queue: QueueSchema,
  /** "What do I do now?" markers: shown after the chef stands still / gets nowhere for this long */
  hints: z.object({
    idleSec: z.number().positive(),
    /** shuffling about within this many px still counts as standing still */
    idleRadius: z.number().nonnegative(),
    stuckSec: z.number().positive(),
  }),
  economy: z.object({
    /** per dish: a banquet pays it for every dish on the ticket */
    orderReward: z.number().nonnegative(),
    maxTip: z.number().nonnegative(),
    latePenalty: z.number().nonnegative(),
    startingWallet: z.number().nonnegative(),
  }),
  /**
   * The helpers of the back room (subagents), by the shop item that hires each.
   * cook: the master (general-purpose) cooks a whole order · find: the scout (Explore) looks up
   * "the same as last time" · plan: the planner (Plan) works out the recipe of a dish off the menu.
   */
  helpers: z
    .record(
      z.string(),
      z.object({
        role: z.enum(['cook', 'find', 'plan']),
        /** as he is called in the game: «Мастер», «Разведчик», «Планировщик» */
        name: z.string(),
        /** coins for every order he takes */
        price: z.number().nonnegative(),
        /** seconds before anything comes out */
        startSec: z.number().nonnegative(),
        /** cook: seconds per dish */
        secPerDish: z.number().positive().optional(),
      }),
    )
    .optional(),
  stations: z.array(StationSchema),
  recipes: z.record(
    z.string(),
    z.object({
      /** as it stands in the menu of the day */
      title: z.string(),
      /** the finished dish: assets/items/<sprite>.png */
      sprite: z.string(),
      /** the product that is chopped (its chopped look: assets/items/<chop>_cut.png) */
      chop: z.string(),
      /** a product that goes onto the plate whole, before the chopped one */
      base: z.string().optional(),
      /** more chopped products: the dish grows out of a smaller one (tomato salad + cucumber) */
      extra: z.array(z.string()).optional(),
      /** there is a recipe card for this dish on the shelf: seconds it takes to make by the card */
      cardSec: z.number().positive().optional(),
      /** the chopped product is cooked in a pot before it is served */
      cook: z.boolean().optional(),
      /** not on the menu: made only while its recipe (read in the archive, or the planner's) lies on the table */
      hidden: z.boolean().optional(),
      chopSec: z.number().positive().optional(),
      cookSec: z.number().positive().optional(),
    }),
  ),
  /** The shifts worked in this kitchen, in order; each is played, scored and replayed on its own. */
  shifts: z
    .array(
      z.object({
        title: z.string(),
        orders: z.array(OrderSchema),
        /** a busier shift overrides the level's queue */
        queue: QueueSchema.optional(),
        /** false: no idle hints (the exam) */
        hints: z.boolean().optional(),
      }),
    )
    .min(1),
  shop: z.array(
    z.object({
      /** tool id: also the icon in assets/ui/<id>.svg and the entry in the upgrade slot's `tools` */
      id: z.string(),
      /**
       * tool: a Claude feature (broom = /clear, the helpers...) · kitchen: a boost or an automation of
       * the kitchen (content/upgrades.json) · look: a colour or a hat for the chef (content/looks.json)
       */
      kind: z.enum(['tool', 'kitchen', 'look']).default('tool'),
      /** revelation card shown after buying: content/cards/<card>.md (every tool has one) */
      card: z.string().optional(),
      price: z.number().nonnegative(),
      title: z.string(),
      /** the Claude Code command it stands for, e.g. "/clear" */
      command: z.string().optional(),
      /** sold from the end of this shift of the level on (default: the first) */
      afterShift: z.number().int().positive().optional(),
      blurb: z.string(),
    }),
  ),
});

/** The map shown between shifts: the levels along a road, in order. Positions are stage pixels on the map art. */
export const MapSchema = z.object({
  /** assets/<background>.svg */
  background: z.string(),
  levels: z.array(
    z.object({
      /** level id; a level with no file in content/levels yet is shown as "coming soon" */
      id: z.string(),
      number: z.number().int().positive(),
      /** how many shifts are worked there */
      shifts: z.number().int().positive(),
      title: z.string(),
      /** top of the level's building: its stars and name plate sit above this point */
      x: z.number(),
      y: z.number(),
      /** where the chef stands when this is the level he has just played (feet point) */
      stand: PointSchema,
    }),
  ),
});

/** What a kitchen purchase does, by shop item id (content/upgrades.json). */
export const UpgradesSchema = z.record(
  z.string(),
  z
    .object({
      speedMul: z.number().positive(),
      chopMul: z.number().positive(),
      cookMul: z.number().positive(),
      washMul: z.number().positive(),
      extraPlates: z.number().int().nonnegative(),
      autoWash: z.boolean(),
      autoNote: z.boolean(),
    })
    .partial(),
);

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
/** The chef's colours and hats (content/looks.json). */
export const LooksSchema = z.object({
  bodyPalette: z.array(Hex).min(1),
  colors: z.array(z.object({ id: z.string(), name: z.string(), free: z.boolean().optional(), swatch: Hex, map: z.record(Hex, Hex).optional() })).min(1),
  hats: z.array(z.object({ id: z.string(), name: z.string(), free: z.boolean().optional() })).min(1),
});

/** The tunes (content/audio/music.json): steps of an eighth note per channel, see src/audio/score.ts. */
export const MusicSchema = z.record(
  z.string(),
  z.object({
    bpm: z.number().positive(),
    channels: z.array(z.object({ wave: z.enum(['square', 'triangle', 'sine', 'sawtooth', 'drums']), gain: z.number().min(0).max(1), notes: z.string() })).min(1),
  }),
);

/** The sound effects (content/audio/sfx.json): a few notes or noise bursts each. */
export const SfxSchema = z.record(
  z.string(),
  z.object({
    wave: z.enum(['square', 'triangle', 'sine', 'sawtooth', 'noise']),
    gain: z.number().min(0).max(1),
    decay: z.boolean().optional(),
    notes: z.array(z.object({ f: z.number().positive(), to: z.number().positive().optional(), dur: z.number().positive() })).min(1),
  }),
);

export type LevelMap = z.infer<typeof MapSchema>;
export type Level = z.infer<typeof LevelSchema>;
export type Station = z.infer<typeof StationSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type Shift = Level['shifts'][number];
export type ShopItem = Level['shop'][number];
export type Rect = z.infer<typeof RectSchema>;
export type Point = z.infer<typeof PointSchema>;
