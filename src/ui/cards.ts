import { marked } from 'marked';
import { getLang, t } from '@/i18n/i18n';

/**
 * Cards are Markdown files with YAML-ish front matter under /content/cards.
 * Front matter keys: title, icon (name of a pixel icon in public/assets/ui), reality (the "in reality" line).
 * Russian cards are content/cards/<id>.md; their translations content/cards/<lang>/<id>.md.
 */
const files = import.meta.glob(['@content/cards/*.md', '@content/cards/*/*.md'], { eager: true, query: '?raw', import: 'default' }) as Record<
  string,
  string
>;

export interface Card {
  id: string;
  title: string;
  icon: string;
  reality: string;
  bodyHtml: string;
}

/** by language, then by id */
const cards = new Map<string, Map<string, Card>>();
for (const [path, raw] of Object.entries(files)) {
  const parts = path.split('/');
  const id = parts.pop()!.replace(/\.md$/, '');
  const dir = parts.pop()!;
  const lang = dir === 'cards' ? 'ru' : dir;
  if (!cards.has(lang)) cards.set(lang, new Map());
  cards.get(lang)!.set(id, parseCard(id, raw));
}

export function parseCard(id: string, raw: string): Card {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const meta: Record<string, string> = {};
  let body = raw;
  if (m) {
    for (const line of m[1]!.split('\n')) {
      const i = line.indexOf(':');
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    body = m[2] ?? '';
  }
  return {
    id,
    title: meta.title ?? id,
    icon: meta.icon ?? '',
    reality: meta.reality ?? '',
    bodyHtml: marked.parse(body, { async: false }) as string,
  };
}

/** The card in the player's language, or the Russian one if it is not translated. */
export function getCard(id: string): Card | undefined {
  return cards.get(getLang())?.get(id) ?? cards.get('ru')?.get(id);
}

/** `icon` in the front matter names a pixel icon from the design canvas: assets/ui/<icon>.svg */
export function iconHtml(icon: string): string {
  return /^[a-z0-9-]+$/.test(icon) ? `<img src="assets/ui/${icon}.svg" alt="">` : icon;
}

export function renderCard(id: string): HTMLElement {
  const card = getCard(id);
  const wrap = document.createElement('div');
  if (!card) {
    wrap.textContent = t('Карточка «{id}» не найдена', { id });
    return wrap;
  }
  wrap.innerHTML = `
    <div class="card-icon" aria-hidden="true">${iconHtml(card.icon)}</div>
    <h2>${card.title}</h2>
    <div class="card-body">${card.bodyHtml}</div>
    <p class="card-reality"><strong>${t('В реальности:')}</strong> ${card.reality}</p>
  `;
  return wrap;
}
