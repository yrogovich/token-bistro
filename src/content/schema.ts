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

export const StationKind = z.enum(['window', 'pantry', 'table', 'stove', 'trash', 'sink', 'upgrade-slot', 'back-room']);

export const StationSchema = z.object({
  id: z.string(),
  kind: StationKind,
  /** Footprint on the floor: blocks the chef and is what he has to stand next to. */
  rect: RectSchema,
  /** pantry crate: the product it holds */
  item: z.string().optional(),
  /** table: centre of each cell */
  slots: z.array(PointSchema).optional(),
  /** stove: centre of each burner */
  burners: z.array(PointSchema).optional(),
  cookSec: z.number().positive().optional(),
  locked: z.boolean().optional(),
  label: z.object({ text: z.string(), x: z.number(), y: z.number(), small: z.boolean().optional() }).optional(),
  /** window: where a customer stands (feet point) and the x he walks in from / out to */
  customer: z.object({ x: z.number(), y: z.number(), enterFrom: z.number(), exitTo: z.number() }).optional(),
  /** upgrade slot: where each tool from the shop stands once bought (centre of its sprite) */
  tools: z.array(z.object({ id: z.string(), x: z.number(), y: z.number() })).optional(),
  /** table: where the capacity meter sits */
  meter: PointSchema.optional(),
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
});

export const LevelSchema = z.object({
  id: z.string(),
  title: z.string(),
  number: z.number().int().positive(),
  subtitle: z.string().optional(),
  stage: z.object({ width: z.number().positive(), height: z.number().positive() }),
  /** texture key of the background image */
  background: z.string(),
  /** walkable area */
  floor: RectSchema,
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
  /** "What do I do now?" markers: shown after the chef stands still / gets nowhere for this long */
  hints: z.object({
    idleSec: z.number().positive(),
    stuckSec: z.number().positive(),
  }),
  economy: z.object({
    orderReward: z.number().nonnegative(),
    maxTip: z.number().nonnegative(),
    latePenalty: z.number().nonnegative(),
    startingWallet: z.number().nonnegative(),
  }),
  stations: z.array(StationSchema),
  recipes: z.record(
    z.string(),
    z.object({
      steps: z.array(z.string()),
      chopSec: z.number().positive().optional(),
      cookSec: z.number().positive().optional(),
    }),
  ),
  orders: z.array(OrderSchema),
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

export type Level = z.infer<typeof LevelSchema>;
export type Station = z.infer<typeof StationSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type ShopItem = Level['shop'][number];
export type Rect = z.infer<typeof RectSchema>;
export type Point = z.infer<typeof PointSchema>;
