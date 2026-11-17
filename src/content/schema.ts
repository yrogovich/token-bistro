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

export const StationKind = z.enum(['window', 'pantry', 'table', 'stove', 'trash', 'sink', 'upgrade-slot', 'back-room', 'shelf']);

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
  /** the shop item that has to be bought before the station works (the shelf: the recipe cards; the back room: the sous-chef) */
  unlock: z.string().optional(),
  /**
   * back room: where the sous-chef stands behind the pass (feet point) and the cells of his own
   * table, where his mess piles up while he works. The tray he brings out stands at `slots[0]`.
   */
  sous: z.object({ x: z.number(), y: z.number(), desk: z.array(PointSchema).min(1) }).optional(),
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
  /** the sous-chef in the back room (once the shop item his station unlocks is bought) */
  sous: z
    .object({
      /** coins for every order he takes */
      price: z.number().nonnegative(),
      /** seconds before the first dish */
      startSec: z.number().nonnegative(),
      /** seconds per dish */
      secPerDish: z.number().positive(),
    })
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
      /** revelation card shown after buying: content/cards/<card>.md */
      card: z.string(),
      price: z.number().nonnegative(),
      title: z.string(),
      /** the Claude Code command it stands for, e.g. "/clear" */
      command: z.string(),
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

export type LevelMap = z.infer<typeof MapSchema>;
export type Level = z.infer<typeof LevelSchema>;
export type Station = z.infer<typeof StationSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type Shift = Level['shifts'][number];
export type ShopItem = Level['shop'][number];
export type Rect = z.infer<typeof RectSchema>;
export type Point = z.infer<typeof PointSchema>;
