import type { StripPart } from '@/rules/recipes';

/** A recipe strip as pixel icons: products are 8×8 art px, steps 16×16, joiners 8×8, all at 2× of the icon grid. */
export function stripHtml(parts: StripPart[]): string {
  return (
    '<span class="strip">' +
    parts.map((p) => `<img class="${p.kind}" src="assets/${p.kind === 'product' ? 'items' : 'ui'}/${p.ref}.${p.kind === 'product' ? 'png' : 'svg'}" alt="">`).join('') +
    '</span>'
  );
}
