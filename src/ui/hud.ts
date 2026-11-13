import type { Level, Point } from '@/content/schema';
import type { TableStatus } from '@/rules/table';

/**
 * In-game HUD, drawn in DOM above the canvas (design canvas: "HUD" layers of the kitchen board).
 * Text stays crisp in the pixel fonts and the scene only has to push numbers into it.
 */

const COIN_SVG = `<svg viewBox="0 0 8 8" width="30" height="30" shape-rendering="crispEdges" aria-hidden="true"><rect x="2" y="0" width="4" height="8" fill="#e8b630"/><rect x="1" y="1" width="6" height="6" fill="#e8b630"/><rect x="0" y="2" width="8" height="4" fill="#e8b630"/><rect x="3" y="2" width="2" height="4" fill="#b07f17"/><rect x="2" y="1" width="2" height="1" fill="#fbe08a"/></svg>`;

/** What the ticket card shows. */
export interface TicketView {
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
  private ticket!: HTMLElement;
  private bubble!: HTMLElement;
  private bubbleTimer: number | undefined;
  private hint!: HTMLElement;
  private hintText = '';
  /** where the hint marker and its label are, so labels under them fade like they do under the chef */
  private hintBox: { x: number; y: number; w: number; h: number } | null = null;
  private pop!: HTMLElement;
  /** 0..1 of the current customer's patience; null = no timer, the bar is hidden */
  private patience: number | null = null;
  private stage = { width: 1280, height: 800 };
  /** labels that fade when the chef walks behind them */
  private fadeable: HTMLElement[] = [];

  /** Build the HUD for a level. Safe to call again on restart. */
  mount(level: Level, opts: { coins?: number; labels?: Record<string, string> } = {}): void {
    this.root.replaceChildren();
    this.stage = level.stage;
    this.fadeable = [];
    this.meter = null;

    this.root.append(
      el(
        'div',
        'hud-level',
        `<div class="num">УРОВЕНЬ ${level.number}</div><div class="title">${level.title}</div>` +
          (level.subtitle ? `<div class="sub">${level.subtitle}</div>` : ''),
      ),
    );

    for (const s of level.stations) {
      if (s.label) {
        const label = el('div', `hud-label${s.label.small ? ' small' : ''}`, opts.labels?.[s.id] ?? s.label.text);
        label.style.left = `${s.label.x}px`;
        label.style.top = `${s.label.y}px`;
        this.root.append(label);
        this.fadeable.push(label);
      }
      if (s.kind === 'table' && s.meter) {
        const segs = Array.from({ length: level.table.capacity }, () => '<div class="seg"></div>').join('');
        this.meter = el('div', 'hud-meter', `<span>СТОЛ</span><div class="segs">${segs}</div><span class="count"></span>`);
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
      '<span><kbd>WASD</kbd>бег</span><span><kbd>E</kbd>взять / положить</span><span><kbd>ESC</kbd>пауза</span>',
    );
    const boxes = Array.from({ length: level.timer.failAtUnhappy }, () => '<div class="box"></div>').join('');
    const unhappy = el('div', 'hud-plate hud-unhappy', `<span>Недовольные</span><div class="boxes">${boxes}</div><span class="px"></span>`);
    bottom.append(coins, keys, unhappy);
    this.root.append(bottom);
    this.coins = coins;
    this.unhappy = unhappy;

    this.ticket = el('div', 'hud-ticket');
    this.ticket.hidden = true;
    this.root.append(this.ticket);

    this.bubble = el('div', 'hud-say');
    this.bubble.hidden = true;
    this.root.append(this.bubble);

    this.hint = el('div', 'hud-hint');
    this.hint.hidden = true;
    this.hintText = '';
    this.hintBox = null;
    this.root.append(this.hint);

    this.pop = el('div', 'hud-pop');
    this.pop.hidden = true;
    coins.append(this.pop);

    this.patience = null;
    this.setCoins(opts.coins ?? level.economy.startingWallet);
    this.setUnhappy(0);
  }

  /** The order ticket at the top: the prompt, with its three fields. null hides it. */
  setTicket(view: TicketView | null): void {
    if (!view) {
      this.ticket.hidden = true;
      return;
    }
    const field = (label: string, value: string | null) =>
      `<span class="k">${label}</span><span${value === null ? ' class="blank"' : ''}>${value ?? '???'}</span>`;
    const body = view.unread
      ? `<div class="unread">${view.forgotten ? 'Шеф забыл заказ. Перечитай билет у окна.' : 'Новый заказ. Прочитай билет у окна.'}</div>`
      : `<div class="fields">${field('КТО', view.who)}${field('ЧТО', view.what)}${field('КАК', view.how)}</div>`;
    this.ticket.classList.toggle('vague', view.vague && !view.unread);
    this.ticket.innerHTML =
      '<div class="patience"><div class="bar"></div></div>' +
      `<div class="row"><div class="portrait"><div style="background-image: url(assets/customers/${view.customer}.png)"></div></div>${body}${
        view.dishIcon && !view.unread ? `<img class="dish" src="assets/items/${view.dishIcon}.png" alt="">` : ''
      }</div>` +
      (view.vague && !view.unread ? '<div class="stamp">РАСПЛЫВЧАТО</div>' : '');
    this.ticket.hidden = false;
    this.setPatience(this.patience);
  }

  /** The patience bar on the ticket. null hides it (timer switched off). */
  setPatience(fraction: number | null): void {
    this.patience = fraction;
    const track = this.ticket.querySelector<HTMLElement>('.patience');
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
