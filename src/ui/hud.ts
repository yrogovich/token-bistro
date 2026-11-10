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
  vague: boolean;
  who: string | null;
  what: string;
  how: string | null;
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
  private stage = { width: 1280, height: 800 };
  /** labels that fade when the chef walks behind them */
  private fadeable: HTMLElement[] = [];

  /** Build the HUD for a level. Safe to call again on restart. */
  mount(level: Level): void {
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
        const label = el('div', `hud-label${s.label.small ? ' small' : ''}`, s.label.text);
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

    this.setCoins(level.economy.startingWallet);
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
      ? '<div class="unread">Новый заказ. Прочитай билет у окна.</div>'
      : `<div class="fields">${field('КТО', view.who)}${field('ЧТО', view.what)}${field('КАК', view.how)}</div>`;
    this.ticket.classList.toggle('vague', view.vague && !view.unread);
    this.ticket.innerHTML =
      '<div class="patience"><div class="bar" style="width: 100%"></div></div>' +
      `<div class="row"><div class="portrait"><div style="background-image: url(assets/customers/${view.customer}.png)"></div></div>${body}</div>` +
      (view.vague && !view.unread ? '<div class="stamp">РАСПЛЫВЧАТО</div>' : '');
    this.ticket.hidden = false;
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
    for (const node of this.fadeable) {
      const hit =
        node.offsetLeft < box.x + box.w &&
        node.offsetLeft + node.offsetWidth > box.x &&
        node.offsetTop < box.y + box.h &&
        node.offsetTop + node.offsetHeight > box.y;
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
