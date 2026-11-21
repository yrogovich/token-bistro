import type { Level, Point } from '@/content/schema';
import { t } from '@/i18n/i18n';
import type { StripPart } from '@/rules/recipes';
import type { TableStatus } from '@/rules/table';
import { stripHtml } from './recipe';

/**
 * In-game HUD, drawn in DOM above the canvas (design canvas: "HUD" layers of the kitchen board).
 * Text stays crisp in the pixel fonts and the scene only has to push numbers into it.
 */

const COIN_SVG = `<svg viewBox="0 0 8 8" width="30" height="30" shape-rendering="crispEdges" aria-hidden="true"><rect x="2" y="0" width="4" height="8" fill="#e8b630"/><rect x="1" y="1" width="6" height="6" fill="#e8b630"/><rect x="0" y="2" width="8" height="4" fill="#e8b630"/><rect x="3" y="2" width="2" height="4" fill="#b07f17"/><rect x="2" y="1" width="2" height="1" fill="#fbe08a"/></svg>`;

/** What the ticket card shows. */
export interface TicketView {
  /** order id */
  id: string;
  /** 0..1 of the customer's patience; null = no timer, the bar is hidden */
  patience: number | null;
  /** customer id: picks the portrait from assets/customers/<id>.png */
  customer: string;
  /** not read yet: the fields stay hidden until the chef walks to the window */
  unread: boolean;
  /** it was read before and then swept off the table: the chef forgot it */
  forgotten?: boolean;
  vague: boolean;
  who: string | null;
  what: string;
  how: string | null;
  /** the dish to cook, as a sprite name in assets/items/<name>.png; null while a vague ticket is still vague */
  dishIcon?: string | null;
  /** how that dish is made, as a row of icons; shown with the dish once the ticket is read */
  recipe?: StripPart[] | null;
  /** a banquet: every dish on the ticket (sprite names), the ones already served marked done */
  banquet?: { sprite: string; done: boolean }[];
  /** the ticket is with a helper in the back room */
  withSous?: boolean;
  /** what has to be found out first, stamped across the ticket */
  stamp?: string;
}

function el(tag: string, className: string, html = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  node.innerHTML = html;
  return node;
}

export class Hud {
  private root = document.getElementById('hud') as HTMLDivElement;
  private meter: HTMLElement | null = null;
  private coins!: HTMLElement;
  private unhappy!: HTMLElement;
  private tickets!: HTMLElement;
  /** what the ticket cards were last built from, to rebuild only when something changes */
  private ticketsKey = '';
  private bubble!: HTMLElement;
  private bubbleTimer: number | undefined;
  private hint!: HTMLElement;
  private nameTag!: HTMLElement;
  private nameText = '';
  private hintText = '';
  /** where the hint marker and its label are, so labels under them fade like they do under the chef */
  private hintBox: { x: number; y: number; w: number; h: number } | null = null;
  private pop!: HTMLElement;
  private stage = { width: 1280, height: 800 };
  /** labels that fade when the chef walks behind them */
  private fadeable: HTMLElement[] = [];

  /** Build the HUD for a level. Safe to call again on restart. */
  mount(level: Level, opts: { coins?: number; labels?: Record<string, string>; shift?: { n: number; of: number; title: string } } = {}): void {
    this.root.replaceChildren();
    this.stage = level.stage;
    this.fadeable = [];
    this.meter = null;

    this.root.append(
      el(
        'div',
        'hud-level',
        `<div class="num">${t('УРОВЕНЬ {n}', { n: level.number })}${opts.shift ? ` · ${t('СМЕНА {n}/{of}', { n: opts.shift.n, of: opts.shift.of })}` : ''}</div><div class="title">${t(level.title)}</div>` +
          (opts.shift ? `<div class="sub">${t(opts.shift.title)}</div>` : level.subtitle ? `<div class="sub">${t(level.subtitle)}</div>` : ''),
      ),
    );

    for (const s of level.stations) {
      if (s.label) {
        const label = el('div', `hud-label${s.label.small ? ' small' : ''}`, opts.labels?.[s.id] ?? t(s.label.text));
        label.style.left = `${s.label.x}px`;
        label.style.top = `${s.label.y}px`;
        this.root.append(label);
        this.fadeable.push(label);
      }
      if (s.kind === 'table' && s.meter) {
        const segs = Array.from({ length: level.table.capacity }, () => '<div class="seg"></div>').join('');
        this.meter = el('div', 'hud-meter', `<span>${t('СТОЛ')}</span><div class="segs">${segs}</div><span class="count"></span>`);
        this.meter.style.left = `${s.meter.x}px`;
        this.meter.style.top = `${s.meter.y}px`;
        this.root.append(this.meter);
        this.fadeable.push(this.meter);
      }
    }

    const bottom = el('div', 'hud-bottom');
    const coins = el('div', 'hud-plate hud-coins', `${COIN_SVG}<span class="px"></span>`);
    const keys = el(
      'div',
      'hud-keys',
      `<span><kbd>WASD</kbd>${t('бег')}</span><span><kbd>E</kbd>${t('взять / положить')}</span><span><kbd>ESC</kbd>${t('пауза')}</span>`,
    );
    const boxes = Array.from({ length: level.timer.failAtUnhappy }, () => '<div class="box"></div>').join('');
    const unhappy = el('div', 'hud-plate hud-unhappy', `<span>${t('Недовольные')}</span><div class="boxes">${boxes}</div><span class="px"></span>`);
    bottom.append(coins, keys, unhappy);
    this.root.append(bottom);
    this.coins = coins;
    this.unhappy = unhappy;

    this.tickets = el('div', 'hud-tickets');
    this.ticketsKey = '';
    this.root.append(this.tickets);


    this.bubble = el('div', 'hud-say');
    this.bubble.hidden = true;
    this.root.append(this.bubble);

    this.nameTag = el('div', 'hud-name');
    this.nameTag.hidden = true;
    this.root.append(this.nameTag);
    this.hint = el('div', 'hud-hint');
    this.hint.hidden = true;
    this.hintText = '';
    this.hintBox = null;
    this.root.append(this.hint);

    this.pop = el('div', 'hud-pop');
    this.pop.hidden = true;
    coins.append(this.pop);

    this.setCoins(opts.coins ?? level.economy.startingWallet);
    this.setUnhappy(0);
  }

  /**
   * The order tickets at the top (the prompts, each with its three fields), one per customer
   * at the window.
   */
  setTickets(views: TicketView[]): void {
    const key = JSON.stringify(views.map((v) => ({ ...v, patience: v.patience === null })));
    if (key !== this.ticketsKey) {
      this.ticketsKey = key;
      const field = (label: string, value: string | null) =>
        `<span class="k">${label}</span><span${value === null ? ' class="blank"' : ''}>${value ?? '???'}</span>`;
      this.tickets.innerHTML = views
        .map((view) => {
          const read = !view.unread || view.withSous;
          const body = read
            ? `<div class="fields">${field(t('КТО'), view.who === null ? null : t(view.who))}${field(t('ЧТО'), t(view.what))}${field(t('КАК'), view.how === null ? null : t(view.how))}</div>`
            : `<div class="unread">${view.forgotten ? t('Шеф забыл заказ. Перечитай билет у окна.') : t('Новый заказ. Прочитай билет у окна.')}</div>`;
          return (
            `<div class="hud-ticket${view.vague && read ? ' vague' : ''}" data-order="${view.id}">` +
            '<div class="patience"><div class="bar"></div></div>' +
            `<div class="row"><div class="portrait"><div style="background-image: url(assets/customers/${view.customer}.png)"></div></div>${body}</div>` +
            (view.dishIcon && read && !view.withSous
              ? `<div class="recipe">${view.recipe ? stripHtml(view.recipe) : ''}<img class="dish" src="assets/items/${view.dishIcon}.png" alt=""></div>`
              : '') +
            (view.banquet && read
              ? `<div class="banquet">${view.banquet.map((d) => `<img class="${d.done ? 'done' : ''}" src="assets/items/${d.sprite}.png" alt="">`).join('')}</div>`
              : '') +
            (view.withSous
              ? `<div class="stamp sous">${t('У СУ-ШЕФА')}</div>`
              : view.stamp && read
                ? `<div class="stamp">${view.stamp}</div>`
                : view.vague && read
                  ? `<div class="stamp">${t('РАСПЛЫВЧАТО')}</div>`
                  : '') +
            '</div>'
          );
        })
        .join('');
    }
    for (const view of views) this.setPatience(view.id, view.patience);
  }

  /** The patience bar on one ticket. null hides it (timer switched off). */
  setPatience(orderId: string, fraction: number | null): void {
    const track = this.tickets.querySelector<HTMLElement>(`[data-order="${orderId}"] .patience`);
    const bar = track?.querySelector<HTMLElement>('.bar');
    if (!track || !bar) return;
    track.hidden = fraction === null;
    if (fraction === null) return;
    // steps of 2%: the bar moves in pixels, not in a smooth slide
    bar.style.width = `${Math.ceil(fraction * 50) * 2}%`;
    bar.dataset.level = fraction > 0.5 ? 'ok' : fraction > 0.25 ? 'warn' : 'low';
  }

  /** "What do I do now?" label above the marker the scene draws. null hides it. */
  setHint(text: string | null, at?: Point): void {
    if (!text || !at) {
      if (!this.hint.hidden) this.hint.hidden = true;
      this.hintBox = null;
      return;
    }
    if (text !== this.hintText) {
      this.hintText = text;
      this.hint.innerHTML = `<kbd>E</kbd>${text}`;
    }
    this.hint.hidden = false;
    const half = this.hint.offsetWidth / 2;
    const x = Math.max(8 + half, Math.min(this.stage.width - 8 - half, at.x));
    this.hint.style.left = `${Math.round(x - half)}px`;
    const top = Math.max(8, at.y - this.hint.offsetHeight);
    this.hint.style.top = `${Math.round(top)}px`;
    // the label plus the arrow below it
    this.hintBox = { x: x - half, y: top, w: half * 2, h: this.hint.offsetHeight + 40 };
  }

  /** What the thing next to the chef is (a pantry crate's product), centred above `at`. null hides it. */
  setName(text: string | null, at?: Point): void {
    if (!text || !at) {
      if (!this.nameTag.hidden) this.nameTag.hidden = true;
      return;
    }
    if (text !== this.nameText) {
      this.nameText = text;
      this.nameTag.textContent = text;
    }
    this.nameTag.hidden = false;
    this.nameTag.style.left = `${Math.round(at.x - this.nameTag.offsetWidth / 2)}px`;
    this.nameTag.style.top = `${Math.round(at.y - this.nameTag.offsetHeight)}px`;
  }

  /** Coins earned or lost just now, floating up from the wallet. */
  popCoins(delta: number): void {
    if (delta === 0) return;
    this.pop.textContent = delta > 0 ? `+${delta}` : `−${-delta}`;
    this.pop.classList.toggle('loss', delta < 0);
    this.pop.hidden = false;
    // restart the CSS animation
    this.pop.style.animation = 'none';
    void this.pop.offsetWidth;
    this.pop.style.animation = '';
  }

  setTable(used: number, capacity: number, status: TableStatus): void {
    if (!this.meter) return;
    this.meter.dataset.status = status;
    this.meter.querySelectorAll('.seg').forEach((seg, i) => seg.classList.toggle('on', i < used));
    this.meter.querySelector('.count')!.textContent = `${used}/${capacity}`;
  }

  setCoins(n: number): void {
    this.coins.querySelector('.px')!.textContent = String(n);
  }

  setUnhappy(n: number): void {
    const boxes = this.unhappy.querySelectorAll('.box');
    boxes.forEach((box, i) => box.classList.toggle('on', i < n));
    this.unhappy.querySelector('.px')!.textContent = `${n}/${boxes.length}`;
  }

  /**
   * The HUD sits above the canvas, so a label would cover the chef when he stands behind it.
   * Fade whatever overlaps his sprite box (stage px).
   */
  avoid(box: { x: number; y: number; w: number; h: number }): void {
    const boxes = this.hintBox ? [box, this.hintBox] : [box];
    for (const node of this.fadeable) {
      const hit = boxes.some(
        (b) =>
          node.offsetLeft < b.x + b.w &&
          node.offsetLeft + node.offsetWidth > b.x &&
          node.offsetTop < b.y + b.h &&
          node.offsetTop + node.offsetHeight > b.y,
      );
      if (node.classList.contains('dim') !== hit) node.classList.toggle('dim', hit);
    }
  }

  /** Speech bubble beside the chef. Keep it to two sentences (design doc §3). */
  say(html: string, chef: Point, ms = 2200): void {
    const w = 240;
    const left = chef.x + 80 + w > this.stage.width - 24 ? chef.x - 80 - w : chef.x + 80;
    this.bubble.innerHTML = html;
    this.bubble.style.left = `${left}px`;
    this.bubble.style.top = `${Math.max(130, Math.min(this.stage.height - 190, chef.y - 120))}px`;
    this.bubble.hidden = false;
    window.clearTimeout(this.bubbleTimer);
    this.bubbleTimer = window.setTimeout(() => (this.bubble.hidden = true), ms);
  }

  hush(): void {
    window.clearTimeout(this.bubbleTimer);
    this.bubble.hidden = true;
  }
}

export const hud = new Hud();
