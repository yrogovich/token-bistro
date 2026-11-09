import { z } from 'zod';

export const RectSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
});

export const StationKind = z.enum([
  'window',
  'pantry',
  'table',
  'stove',
  'trash',
  'upgrade-slot',
  'back-room',
]);

export const StationSchema = z.object({
  id: z.string(),
  kind: StationKind,
  rect: RectSchema,
  items: z.array(z.string()).optional(),
  burners: z.number().int().positive().optional(),
  cookSec: z.number().positive().optional(),
  locked: z.boolean().optional(),
});

export const OrderSchema = z.object({
  tick: z.number().int().positive(),
  customer: z.string(),
  dish: z.string().nullable(),
  note: z.string().optional(),
  vague: z.boolean(),
  acceptAnyChance: z.number().min(0).max(1).optional(),
  patienceSec: z.number().positive(),
});

export const LevelSchema = z.object({
  id: z.string(),
  title: z.string(),
  grid: z.object({
    cols: z.number().int().positive(),
    rows: z.number().int().positive(),
    cell: z.number().int().positive(),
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
  shop: z.array(z.object({ id: z.string(), card: z.string(), price: z.number().nonnegative() })),
});

export type Level = z.infer<typeof LevelSchema>;
export type Station = z.infer<typeof StationSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type Rect = z.infer<typeof RectSchema>;
