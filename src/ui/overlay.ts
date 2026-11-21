import type { Point, ShopItem } from '@/content/schema';
import { MAX_STARS, type LevelState } from '@/rules/progress';
import type { StripPart } from '@/rules/recipes';
import { canAfford, ledgerTotal, type Ledger } from '@/rules/economy';
import { getCard, iconHtml, renderCard } from './cards';
import { LANGS, t } from '@/i18n/i18n';
import { NAME_MAX, type Look } from '@/rules/looks';
import type { Lang } from '@/save/save';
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

/** The shelves of the shop, in order. */
const SHOP_TABS: { kind: ShopItem['kind']; title: string }[] = [
  { kind: 'tool', title: 'Claude' },
  { kind: 'kitchen', title: 'Кухня' },
  { kind: 'look', title: 'Гардероб' },
];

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
    soundOn: () => boolean;
    onToggleSound: () => void;
    musicOn: () => boolean;
    onToggleMusic: () => void;
    /** the dishes of this level */
    menu: MenuDish[];
    /** show the map of levels; `back` returns to this menu */
    onMap: (back: () => void) => void;
  }): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', t('Пауза')));
    panel.append(button(t('Продолжить'), actions.onResume));
    panel.append(button(t('Меню дня'), () => this.openMenu(actions.menu, () => this.openPauseMenu(actions))));
    panel.append(button(t('Карта уровней'), () => actions.onMap(() => this.openPauseMenu(actions))));
    panel.append(button(t('Перезапустить уровень'), actions.onRestart));
    panel.append(button(t('Энциклопедия'), () => this.openEncyclopedia(() => this.openPauseMenu(actions))));
    panel.append(
      button(actions.timerOn() ? t('Таймер заказов: включён') : t('Таймер заказов: выключен, без чаевых'), () => {
        actions.onToggleTimer();
        this.openPauseMenu(actions);
      }),
    );
    panel.append(
      button(actions.soundOn() ? t('Звуки: включены') : t('Звуки: выключены'), () => {
        actions.onToggleSound();
        this.openPauseMenu(actions);
      }),
    );
    panel.append(
      button(actions.musicOn() ? t('Музыка: включена') : t('Музыка: выключена'), () => {
        actions.onToggleMusic();
        this.openPauseMenu(actions);
      }),
    );
    this.open(panel);
  }

  /** Too many unhappy customers: the shift is lost and starts over. */
  openShiftFailed(unhappy: number, onRestart: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', t('Смена сорвана')));
    panel.append(el('p', 'summary', t('Недовольных клиентов: {n}. Монеты за эту смену не засчитаны.', { n: unhappy })));
    panel.append(button(t('Ещё раз'), onRestart));
    this.open(panel);
    this.modal = true;
  }

  /**
   * End of the shift (design canvas: "После уровня — магазин и карточка"): what the shift
   * brought in, the two purchases, and the revelation card of whatever was just bought.
   */
  openShop(view: () => ShopView, actions: { onBuy: (id: string) => void; onNext: () => void }, revealed?: ShopItem, tab?: ShopItem['kind']): void {
    const v = view();
    const screen = el('div', 'shop');
    const unhappy = v.customers.filter((c) => !c.happy).length;
    const stars = Math.max(0, 3 - unhappy);
    const row = (label: string, value: string) => `<span>${label}</span><span class="px">${value}</span>`;

    screen.innerHTML = `
      <img class="shop-bg" src="assets/shop-bg.svg" alt="">
      <div class="shop-sign">${t('ЛАВКА ШЕФА')}</div>
      <div class="shop-head">
        <div class="num">${t('УРОВЕНЬ {n} · СМЕНА {shift} ИЗ {of}', { n: v.levelNumber, shift: v.shift, of: v.shifts })}</div>
        <div class="title">${t('Смена закрыта')}</div>
      </div>
      <div class="shop-wallet"><img src="assets/ui/coin.svg" alt=""><span>${v.wallet}</span></div>
      <div class="shop-results">
        <div class="top">
          <div class="h">${t('Итог смены')}</div>
          <div class="stars">${[0, 1, 2].map((i) => `<img src="assets/ui/star.svg" alt=""${i < stars ? '' : ' class="off"'}>`).join('')}</div>
        </div>
        <div class="rows">
          ${row(t('Заказы'), `+${v.ledger.orders}`)}
          ${row(t('Чаевые за скорость'), `+${v.ledger.tips}`)}
          ${v.ledger.penalties > 0 ? row(t('Опоздания'), `−${v.ledger.penalties}`) : ''}
          ${v.ledger.fees > 0 ? row(t('Су-шефу'), `−${v.ledger.fees}`) : ''}
        </div>
        <div class="rule"></div>
        <div class="total"><span>${t('Всего')}</span><span class="px">+${ledgerTotal(v.ledger)}</span></div>
        <div class="sub">${t('Клиенты')}</div>
        <div class="faces">
          ${v.customers
            .map((c) => `<div class="face${c.happy ? '' : ' sad'}"><div style="background-image: url(assets/customers/${c.customer}.png)"></div></div>`)
            .join('')}
          <span class="px${unhappy > 0 ? ' bad' : ''}">${unhappy}/${v.failAtUnhappy}</span>
        </div>
      </div>
      <div class="shop-list"><div class="h">${t('Покупки')}</div></div>
    `;

    const list = screen.querySelector('.shop-list')!;
    // the shop's shelves: the Claude tools, the kitchen, the wardrobe; one is shown at a time
    const kinds = SHOP_TABS.filter((tab) => v.items.some((i) => i.kind === tab.kind));
    const forSale = (k: ShopItem['kind']): boolean => v.items.some((i) => i.kind === k && !v.owned.includes(i.id));
    const active = tab ?? revealed?.kind ?? kinds.find((k) => forSale(k.kind))?.kind ?? kinds[0]?.kind ?? 'tool';
    if (kinds.length > 1) {
      const tabs = el('div', 'shop-tabs');
      for (const tab of kinds) {
        const b = el('button', `shop-tab${tab.kind === active ? ' on' : ''}${forSale(tab.kind) ? ' new' : ''}`, t(tab.title));
        b.type = 'button';
        b.addEventListener('click', () => this.openShop(view, actions, undefined, tab.kind));
        tabs.append(b);
      }
      list.append(tabs);
    }
    const shelf = v.items.filter((i) => i.kind === active);
    // what is already in the kitchen is one row of icons; only what can still be bought gets a card
    const have = shelf.filter((i) => v.owned.includes(i.id) && i.id !== revealed?.id);
    const sale = shelf.filter((i) => !have.includes(i));
    if (have.length > 0 && sale.length > 0) {
      const row = el('div', 'shop-owned');
      row.innerHTML = `<span>${t('Уже на кухне:')}</span>`;
      for (const item of have) row.insertAdjacentHTML('beforeend', `<img src="assets/ui/${item.id}.svg" alt="${t(item.title)}" title="${t(item.title)}">`);
      list.append(row);
    }
    const cards = have.length > 0 && sale.length > 0 ? sale : shelf;
    // three tools and more: smaller cards, so the list stays above the road
    list.classList.toggle('many', cards.length > 2);
    for (const item of cards) {
      const owned = v.owned.includes(item.id);
      const card = el('div', `shop-item${owned ? ' owned' : ''}`);
      card.innerHTML = `
        <div class="icon"><img src="assets/ui/${item.id}.svg" alt=""></div>
        <div class="text">
          <div class="name">${t(item.title)}${item.command ? ` <span class="cmd">${item.command}</span>` : ''}</div>
          <div class="blurb">${t(item.blurb)}</div>
        </div>
      `;
      const buy = el('button', 'shop-buy');
      buy.type = 'button';
      if (owned) {
        buy.classList.add('done');
        buy.textContent = `✓ ${t('КУПЛЕНО')}`;
        buy.disabled = true;
      } else {
        buy.innerHTML = `${item.price} <img src="assets/ui/coin.svg" alt="">`;
        buy.disabled = !canAfford(v.wallet, item.price);
        buy.addEventListener('click', () => {
          actions.onBuy(item.id);
          this.openShop(view, actions, item, active);
        });
      }
      card.append(buy);
      list.append(card);
    }

    const card = revealed?.card ? getCard(revealed.card) : undefined;
    if (card) {
      const reveal = el('div', 'shop-reveal');
      reveal.innerHTML = `
        <div class="num">${t('НОВАЯ КАРТОЧКА')}</div>
        <div class="burst">${iconHtml(card.icon)}</div>
        <div class="name">${card.title}</div>
        <div class="body">${card.bodyHtml}</div>
        <div class="reality"><b>${t('В реальности:')}</b> ${card.reality}</div>
      `;
      screen.append(reveal);
    }

    const next = el('button', 'shop-next', t('НА КАРТУ ▶'));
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
  openMap(
    view: { background: string; nodes: MapNode[] },
    actions: { onPlay: (id: string, shift: number) => void; onBack?: () => void; onWardrobe?: () => void; onLanguage?: () => void },
  ): void {
    const screen = el('div', 'map');
    screen.innerHTML = `
      <img class="map-bg" src="assets/${view.background}.svg" alt="">
      <div class="map-head"><div class="num">${t('КАРТА')}</div><div class="title">${t('Дорога шефа')}</div></div>
    `;
    const here = view.nodes.find((n) => n.current);
    if (here) {
      const chef = el('div', 'map-chef');
      chef.style.backgroundImage = 'var(--chef-sheet, url(assets/chef.png))';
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
        `<span class="plate"><span class="num">${node.number}</span> <span class="name"></span>${soon ? `<span class="note">${t('СКОРО')}</span>` : ''}</span>`;
      box.querySelector('.name')!.textContent = t(node.title);
      // one chip per shift: its number and its stars, or a lock until the shift before it is done
      const row = box.querySelector('.shifts');
      for (const shift of row ? node.shifts : []) {
        const open = shift.state === 'open';
        const chip = el('button', `map-shift${open ? '' : ' locked'}${shift.next ? ' next' : ''}`);
        chip.type = 'button';
        chip.disabled = !open;
        chip.title = t('Смена {n}', { n: shift.n });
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
    // the chef's looks and the language can be changed between shifts
    const corner = el('div', 'map-corner');
    if (actions.onWardrobe) {
      const b = el('button', 'map-tool', t('Гардероб'));
      b.type = 'button';
      b.addEventListener('click', actions.onWardrobe);
      corner.append(b);
    }
    if (actions.onLanguage) {
      const b = el('button', 'map-tool', LANGS.map((l) => l.id.toUpperCase()).join(' · '));
      b.type = 'button';
      b.addEventListener('click', actions.onLanguage);
      corner.append(b);
    }
    if (corner.childElementCount) screen.append(corner);
    if (actions.onBack) {
      const back = el('button', 'map-back', t('← НАЗАД'));
      back.type = 'button';
      back.addEventListener('click', actions.onBack);
      screen.append(back);
    }
    this.open(screen);
    this.modal = !actions.onBack;
    first?.focus();
  }

  /** What this level's customers can order and how each dish is made: pictures only. */
  /** The first screen: the game's name and its languages (each written in itself). */
  openLanguage(current: Lang, onPick: (lang: Lang) => void): void {
    const screen = el('div', 'start');
    screen.innerHTML = `
      <img class="start-bg" src="assets/shop-bg.svg" alt="">
      <div class="start-box">
        <div class="start-logo">TOKEN BISTRO</div>
        <div class="start-sub">Язык · Język · Language</div>
        <div class="start-langs"></div>
        <div class="start-note">Неофициальная игра, не связана с Anthropic · Gra nieoficjalna · Unofficial, not affiliated with Anthropic</div>
      </div>
    `;
    const row = screen.querySelector('.start-langs')!;
    let focus: HTMLButtonElement | undefined;
    for (const l of LANGS) {
      const b = el('button', `start-lang${l.id === current ? ' on' : ''}`, l.name);
      b.type = 'button';
      b.addEventListener('click', () => onPick(l.id));
      if (l.id === current) focus = b;
      row.append(b);
    }
    this.open(screen);
    this.modal = true;
    focus?.focus();
  }

  /**
   * The wardrobe: the chef's name, colour and hat, with a live preview. Looks not bought yet are shown
   * locked. `paint` returns the chef's sheet in a look, as an image URL.
   */
  openWardrobe(
    view: {
      look: Look;
      colors: { id: string; name: string; swatch: string; owned: boolean }[];
      hats: { id: string; name: string; owned: boolean }[];
      first: boolean;
    },
    actions: { paint: (look: Look) => string; onDone: (look: Look) => void; onBack?: () => void },
  ): void {
    const look: Look = { ...view.look };
    const screen = el('div', 'start');
    screen.innerHTML = `
      <img class="start-bg" src="assets/shop-bg.svg" alt="">
      <div class="wardrobe">
        <div class="h">${t('Твой повар')}</div>
        <div class="wardrobe-body">
          <div class="chef-preview"></div>
          <div class="wardrobe-choices">
            <label class="k">${t('Имя')}</label>
            <input class="chef-name" type="text" maxlength="${NAME_MAX}" spellcheck="false">
            <div class="k">${t('Цвет')}</div>
            <div class="swatches"></div>
            <div class="k">${t('Головной убор')}</div>
            <div class="hats"></div>
            <div class="wardrobe-note">${t('Новые цвета и головные уборы продаются в лавке после смен.')}</div>
          </div>
        </div>
        <div class="wardrobe-buttons"></div>
      </div>
    `;
    const preview = screen.querySelector<HTMLElement>('.chef-preview')!;
    const name = screen.querySelector<HTMLInputElement>('.chef-name')!;
    name.value = look.name;
    name.placeholder = t('Шеф');
    name.addEventListener('input', () => (look.name = name.value));
    // the keys typed into the name are not the game's
    name.addEventListener('keydown', (e) => e.stopPropagation());
    const redraw = (): void => {
      preview.style.backgroundImage = `url(${actions.paint(look)})`;
      screen.querySelectorAll<HTMLElement>('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === look.color));
      screen.querySelectorAll<HTMLElement>('[data-hat]').forEach((b) => b.classList.toggle('on', b.dataset.hat === look.hat));
    };
    const swatches = screen.querySelector('.swatches')!;
    for (const c of view.colors) {
      const b = el('button', `swatch${c.owned ? '' : ' locked'}`);
      b.type = 'button';
      b.dataset.color = c.id;
      b.title = c.owned ? c.name : `${c.name} · ${t('в лавке')}`;
      b.innerHTML = `<img src="assets/ui/look-${c.id}.svg" alt="">${c.owned ? '' : '<img class="lock" src="assets/ui/lock.svg" alt="">'}`;
      b.disabled = !c.owned;
      b.addEventListener('click', () => {
        look.color = c.id;
        redraw();
      });
      swatches.append(b);
    }
    const hats = screen.querySelector('.hats')!;
    for (const h of view.hats) {
      const b = el('button', `swatch${h.owned ? '' : ' locked'}`);
      b.type = 'button';
      b.dataset.hat = h.id;
      b.title = h.owned ? h.name : `${h.name} · ${t('в лавке')}`;
      b.innerHTML = `<img src="assets/ui/look-${h.id}.svg" alt="">${h.owned ? '' : '<img class="lock" src="assets/ui/lock.svg" alt="">'}`;
      b.disabled = !h.owned;
      b.addEventListener('click', () => {
        look.hat = h.id;
        redraw();
      });
      hats.append(b);
    }
    const buttons = screen.querySelector('.wardrobe-buttons')!;
    if (actions.onBack) buttons.append(button(t('← Назад'), actions.onBack));
    const done = button(view.first ? t('Дальше ▶') : t('Готово'), () => actions.onDone({ ...look }));
    done.classList.add('primary');
    buttons.append(done);
    redraw();
    this.open(screen);
    this.modal = true;
    name.focus();
  }

  /** One line of the intro under its scene, typed out; any click or key goes on. */
  openCaption(view: { text: string; step: number; of: number; final: boolean; onNext: () => void; onSkip: () => void }): void {
    const box = el('div', 'caption');
    box.innerHTML = `<div class="caption-text"></div><div class="caption-row"><span class="caption-step">${view.step} / ${view.of}</span></div>`;
    const text = box.querySelector<HTMLElement>('.caption-text')!;
    let shown = 0;
    const timer = window.setInterval(() => {
      shown = Math.min(view.text.length, shown + 2);
      text.textContent = view.text.slice(0, shown);
      if (shown >= view.text.length) window.clearInterval(timer);
    }, 30);
    const row = box.querySelector('.caption-row')!;
    if (!view.final) {
      const skip = button(t('Пропустить'), () => {
        window.clearInterval(timer);
        view.onSkip();
      });
      skip.classList.add('ghost');
      row.append(skip);
    }
    const next = button(view.final ? t('Начать первую смену ▶') : t('Дальше ▶'), () => {
      window.clearInterval(timer);
      view.onNext();
    });
    next.classList.add('primary');
    row.append(next);
    this.open(box);
    this.modal = true;
  }

  openMenu(dishes: MenuDish[], onBack: () => void): void {
    const panel = el('div', 'panel menu');
    panel.append(el('h1', '', t('Меню дня')));
    for (const dish of dishes) {
      const row = el('div', 'menu-dish');
      row.innerHTML = `<img class="dish" src="assets/items/${dish.sprite}.png" alt=""><span class="title"></span>${stripHtml(dish.recipe)}`;
      row.querySelector('.title')!.textContent = t(dish.title);
      panel.append(row);
    }
    panel.append(button(t('← Назад'), onBack));
    this.open(panel);
  }

  openEncyclopedia(onBack: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', t('Энциклопедия')));
    for (const id of ['clear', 'compact']) {
      panel.append(button(getCard(id)?.title ?? id, () => this.openCard(id, () => this.openEncyclopedia(onBack))));
    }
    panel.append(button(t('← Назад'), onBack));
    this.open(panel);
  }

  /** Revelation card: icon + 1–2 lines of analogy + "in reality" (design doc §3). */
  openCard(cardId: string, onBack: () => void): void {
    const panel = el('div', 'panel card');
    panel.append(renderCard(cardId));
    panel.append(button(t('← Назад'), onBack));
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
