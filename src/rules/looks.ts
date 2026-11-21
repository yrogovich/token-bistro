/**
 * The chef's looks: the colour of his body, what he wears on his head, his name. A few are free
 * from the start; the rest are sold in the shops along the road (shop item `look-<id>`).
 * Colours are a palette swap of the body's oranges (content/looks.json); each hat is its own sheet.
 */

export interface LookDefs {
  /** the body's colours in the chef sheet, as drawn (the orange chef) */
  bodyPalette: string[];
  /** `map`: body colour -> this colour's; absent for the chef as drawn */
  colors: { id: string; name: string; free?: boolean; swatch: string; map?: Record<string, string> }[];
  hats: { id: string; name: string; free?: boolean }[];
}

export interface Look {
  name: string;
  color: string;
  hat: string;
}

export const DEFAULT_LOOK: Look = { name: '', color: 'orange', hat: 'toque' };

/** The shop item that unlocks a colour or a hat. */
export const lookItem = (id: string): string => `look-${id}`;

/** The colours and hats the player may put on: the free ones and those bought. */
export function ownedLooks(defs: LookDefs, purchases: string[]): { colors: string[]; hats: string[] } {
  const mine = (o: { id: string; free?: boolean }): boolean => !!o.free || purchases.includes(lookItem(o.id));
  return { colors: defs.colors.filter(mine).map((c) => c.id), hats: defs.hats.filter(mine).map((h) => h.id) };
}

/** The look as it may be worn: anything not owned (or unknown) falls back to the first free one. */
export function wearable(defs: LookDefs, purchases: string[], look: Look): Look {
  const owned = ownedLooks(defs, purchases);
  return {
    name: look.name,
    color: owned.colors.includes(look.color) ? look.color : (owned.colors[0] ?? DEFAULT_LOOK.color),
    hat: owned.hats.includes(look.hat) ? look.hat : (owned.hats[0] ?? DEFAULT_LOOK.hat),
  };
}

/** A body colour of the sheet as it is in this look's colour (anything else stays as it is). */
export function recolor(defs: LookDefs, colorId: string, hex: string): string {
  return defs.colors.find((c) => c.id === colorId)?.map?.[hex.toLowerCase()] ?? hex;
}

/** The longest name that fits over the chef's head and on the tickets. */
export const NAME_MAX = 14;

/** A name as typed, made safe: trimmed, no markup, not too long. */
export function cleanName(raw: string): string {
  return raw.replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
}
