import type { Point, ShopItem } from '@/content/schema';
import { MAX_STARS, type LevelState } from '@/rules/progress';
import type { StripPart } from '@/rules/recipes';
import { canAfford, ledgerTotal, type Ledger } from '@/rules/economy';
import { getCard, iconHtml, renderCard } from './cards';
import { stripHtml } from './recipe';

/**
 * DOM overlay above the Phaser canvas: pause menu, shop, encyclopedia, revelation cards.
 * Text-heavy UI lives here; the kitchen stays pixel-art inside the canvas.
 */

/** Everything the end-of-shift screen shows. Rebuilt by the caller after every purchase. */
/** One line of the menu of the day: the dish and how it is made. */
export interface MenuDish {
  title: string;
  /** assets/items/<sprite>.png */
  sprite: string;
  recipe: StripPart[];
}

/** One kitchen on the map of levels. */
export interface MapNode {
  id: string;
  number: number;
  title: string;
  /** top of its building on the map art, stage px */
  x: number;
  y: number;
  stand: Point;
  /** the level the chef has just played */
  current: boolean;
  shifts: {
    /** from 1 */
    n: number;
    state: LevelState;
    /** best result so far */
    stars: number;
    /** the one to play next: it gets the focus */
    next: boolean;
  }[];
}

export interface ShopView {
  levelNumber: number;
  /** which shift of the level this was, and out of how many */
  shift: number;
  shifts: number;
  ledger: Ledger;
  /** one entry per order, in the order they came */
  customers: { customer: string; happy: boolean }[];
  failAtUnhappy: number;
  wallet: number;
  items: ShopItem[];
  owned: string[];
}

class Overlay {
  private root = document.getElementById('overlay') as HTMLDivElement;

  /** A modal screen (end of shift) cannot be dismissed with Esc. */
  private modal = false;

  isModal(): boolean {
    return this.modal && this.isOpen();
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  close(): void {
    this.root.hidden = true;
    this.root.replaceChildren();
    this.modal = false;
  }

  private open(content: HTMLElement): void {
    this.root.replaceChildren(content);
    this.root.hidden = false;
  }

  openPauseMenu(actions: {
    onResume: () => void;
    onRestart: () => void;
    timerOn: () => boolean;
    onToggleTimer: () => void;
    /** the dishes of this level */
    menu: MenuDish[];
    /** show the map of levels; `back` returns to this menu */
    onMap: (back: () => void) => void;
  }): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Пауза'));
    panel.append(button('Продолжить', actions.onResume));
    panel.append(button('Меню дня', () => this.openMenu(actions.menu, () => this.openPauseMenu(actions))));
    panel.append(button('Карта уровней', () => actions.onMap(() => this.openPauseMenu(actions))));
    panel.append(button('Перезапустить уровень', actions.onRestart));
    panel.append(button('Энциклопедия', () => this.openEncyclopedia(() => this.openPauseMenu(actions))));
    panel.append(
      button(`Таймер заказов: ${actions.timerOn() ? 'включён' : 'выключен, без чаевых'}`, () => {
        actions.onToggleTimer();
        this.openPauseMenu(actions);
      }),
    );
    this.open(panel);
  }

  /** Too many unhappy customers: the shift is lost and starts over. */
  openShiftFailed(unhappy: number, onRestart: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Смена сорвана'));
    panel.append(el('p', 'summary', `Недовольных клиентов: ${unhappy}. Монеты за эту смену не засчитаны.`));
    panel.append(button('Ещё раз', onRestart));
    this.open(panel);
    this.modal = true;
  }

  /**
   * End of the shift (design canvas: "После уровня — магазин и карточка"): what the shift
   * brought in, the two purchases, and the revelation card of whatever was just bought.
   */
  openShop(view: () => ShopView, actions: { onBuy: (id: string) => void; onNext: () => void }, revealed?: ShopItem): void {
    const v = view();
    const screen = el('div', 'shop');
    const unhappy = v.customers.filter((c) => !c.happy).length;
    const stars = Math.max(0, 3 - unhappy);
    const row = (label: string, value: string) => `<span>${label}</span><span class="px">${value}</span>`;

    screen.innerHTML = `
      <img class="shop-bg" src="assets/shop-bg.svg" alt="">
      <div class="shop-sign">ЛАВКА ШЕФА</div>
      <div class="shop-head">
        <div class="num">УРОВЕНЬ ${v.levelNumber} · СМЕНА ${v.shift} ИЗ ${v.shifts}</div>
        <div class="title">Смена закрыта</div>
      </div>
      <div class="shop-wallet"><img src="assets/ui/coin.svg" alt=""><span>${v.wallet}</span></div>
      <div class="shop-results">
        <div class="top">
          <div class="h">Итог смены</div>
          <div class="stars">${[0, 1, 2].map((i) => `<img src="assets/ui/star.svg" alt=""${i < stars ? '' : ' class="off"'}>`).join('')}</div>
        </div>
        <div class="rows">
          ${row('Заказы', `+${v.ledger.orders}`)}
          ${row('Чаевые за скорость', `+${v.ledger.tips}`)}
          ${v.ledger.penalties > 0 ? row('Опоздания', `−${v.ledger.penalties}`) : ''}
          ${v.ledger.fees > 0 ? row('Су-шефу', `−${v.ledger.fees}`) : ''}
        </div>
        <div class="rule"></div>
        <div class="total"><span>Всего</span><span class="px">+${ledgerTotal(v.ledger)}</span></div>
        <div class="sub">Клиенты</div>
        <div class="faces">
          ${v.customers
            .map((c) => `<div class="face${c.happy ? '' : ' sad'}"><div style="background-image: url(assets/customers/${c.customer}.png)"></div></div>`)
            .join('')}
          <span class="px${unhappy > 0 ? ' bad' : ''}">${unhappy}/${v.failAtUnhappy}</span>
        </div>
      </div>
      <div class="shop-list"><div class="h">Покупки</div></div>
    `;

    const list = screen.querySelector('.shop-list')!;
    // three tools and more: smaller cards, so the list stays above the road
    list.classList.toggle('many', v.items.length > 2);
    for (const item of v.items) {
      const owned = v.owned.includes(item.id);
      const card = el('div', `shop-item${owned ? ' owned' : ''}`);
      card.innerHTML = `
        <div class="icon"><img src="assets/ui/${item.id}.svg" alt=""></div>
        <div class="text">
          <div class="name">${item.title} <span class="cmd">${item.command}</span></div>
          <div class="blurb">${item.blurb}</div>
        </div>
      `;
      const buy = el('button', 'shop-buy');
      buy.type = 'button';
      if (owned) {
        buy.classList.add('done');
        buy.textContent = '✓ КУПЛЕНО';
        buy.disabled = true;
      } else {
        buy.innerHTML = `${item.price} <img src="assets/ui/coin.svg" alt="">`;
        buy.disabled = !canAfford(v.wallet, item.price);
        buy.addEventListener('click', () => {
          actions.onBuy(item.id);
          this.openShop(view, actions, item);
        });
      }
      card.append(buy);
      list.append(card);
    }

    const card = revealed && getCard(revealed.card);
    if (card) {
      const reveal = el('div', 'shop-reveal');
      reveal.innerHTML = `
        <div class="num">НОВАЯ КАРТОЧКА</div>
        <div class="burst">${iconHtml(card.icon)}</div>
        <div class="name">${card.title}</div>
        <div class="body">${card.bodyHtml}</div>
        <div class="reality"><b>В реальности:</b> ${card.reality}</div>
      `;
      screen.append(reveal);
    }

    const next = el('button', 'shop-next', 'НА КАРТУ ▶');
    next.type = 'button';
    next.addEventListener('click', actions.onNext);
    screen.append(next);

    this.open(screen);
    this.modal = true;
    next.focus();
  }

  /**
   * The road between the levels (design canvas: "Карта уровней"): over each kitchen its shifts
   * with their stars, a click starts an open one. `onBack` is there when the map was opened from the pause menu.
   */
  openMap(view: { background: string; nodes: MapNode[] }, actions: { onPlay: (id: string, shift: number) => void; onBack?: () => void }): void {
    const screen = el('div', 'map');
    screen.innerHTML = `
      <img class="map-bg" src="assets/${view.background}.svg" alt="">
      <div class="map-head"><div class="num">КАРТА</div><div class="title">Дорога шефа</div></div>
    `;
    const here = view.nodes.find((n) => n.current);
    if (here) {
      const chef = el('div', 'map-chef');
      chef.style.backgroundImage = 'url(assets/chef.png)';
      chef.style.left = `${here.stand.x}px`;
      chef.style.top = `${here.stand.y}px`;
      screen.append(chef);
    }
    let first: HTMLButtonElement | undefined;
    for (const node of view.nodes) {
      const soon = node.shifts.every((s) => s.state === 'soon');
      const box = el('div', `map-node${soon ? ' soon' : ''}`);
      box.style.left = `${node.x}px`;
      box.style.top = `${node.y - 8}px`;
      box.innerHTML =
        (soon ? '<img class="lock" src="assets/ui/lock.svg" alt="">' : '<div class="shifts"></div>') +
        `<span class="plate"><span class="num">${node.number}</span> <span class="name"></span>${soon ? '<span class="note">СКОРО</span>' : ''}</span>`;
      box.querySelector('.name')!.textContent = node.title;
      // one chip per shift: its number and its stars, or a lock until the shift before it is done
      const row = box.querySelector('.shifts');
      for (const shift of row ? node.shifts : []) {
        const open = shift.state === 'open';
        const chip = el('button', `map-shift${open ? '' : ' locked'}${shift.next ? ' next' : ''}`);
        chip.type = 'button';
        chip.disabled = !open;
        chip.title = `Смена ${shift.n}`;
        chip.innerHTML =
          `<span class="n">${shift.n}</span>` +
          (open
            ? `<span class="stars">${Array.from({ length: MAX_STARS }, (_, i) => `<img src="assets/ui/star.svg" alt=""${i < shift.stars ? '' : ' class="off"'}>`).join('')}</span>`
            : '<img class="lock" src="assets/ui/lock.svg" alt="">');
        if (open) chip.addEventListener('click', () => actions.onPlay(node.id, shift.n));
        if (open && (shift.next || !first)) first = chip;
        row!.append(chip);
      }
      screen.append(box);
    }
    if (actions.onBack) {
      const back = el('button', 'map-back', '← НАЗАД');
      back.type = 'button';
      back.addEventListener('click', actions.onBack);
      screen.append(back);
    }
    this.open(screen);
    this.modal = !actions.onBack;
    first?.focus();
  }

  /** What this level's customers can order and how each dish is made: pictures only. */
  openMenu(dishes: MenuDish[], onBack: () => void): void {
    const panel = el('div', 'panel menu');
    panel.append(el('h1', '', 'Меню дня'));
    for (const dish of dishes) {
      const row = el('div', 'menu-dish');
      row.innerHTML = `<img class="dish" src="assets/items/${dish.sprite}.png" alt=""><span class="title"></span>${stripHtml(dish.recipe)}`;
      row.querySelector('.title')!.textContent = dish.title;
      panel.append(row);
    }
    panel.append(button('← Назад', onBack));
    this.open(panel);
  }

  openEncyclopedia(onBack: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Энциклопедия'));
    for (const id of ['clear', 'compact']) {
      panel.append(button(getCard(id)?.title ?? id, () => this.openCard(id, () => this.openEncyclopedia(onBack))));
    }
    panel.append(button('← Назад', onBack));
    this.open(panel);
  }

  /** Revelation card: icon + 1–2 lines of analogy + "in reality" (design doc §3). */
  openCard(cardId: string, onBack: () => void): void {
    const panel = el('div', 'panel card');
    panel.append(renderCard(cardId));
    panel.append(button('← Назад', onBack));
    this.open(panel);
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = el('button', 'btn', label);
  b.addEventListener('click', onClick);
  return b;
}

export const overlay = new Overlay();
