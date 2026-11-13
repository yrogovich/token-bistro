import type { ShopItem } from '@/content/schema';
import { canAfford, ledgerTotal, type Ledger } from '@/rules/economy';
import { getCard, iconHtml, renderCard } from './cards';

/**
 * DOM overlay above the Phaser canvas: pause menu, shop, encyclopedia, revelation cards.
 * Text-heavy UI lives here; the kitchen stays pixel-art inside the canvas.
 */

/** Everything the end-of-shift screen shows. Rebuilt by the caller after every purchase. */
export interface ShopView {
  levelNumber: number;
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

  openPauseMenu(actions: { onResume: () => void; onRestart: () => void; timerOn: () => boolean; onToggleTimer: () => void }): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Пауза'));
    panel.append(button('Продолжить', actions.onResume));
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
        <div class="num">УРОВЕНЬ ${v.levelNumber} ПРОЙДЕН</div>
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

    const next = el('button', 'shop-next', 'НОВАЯ СМЕНА ▶');
    next.type = 'button';
    next.addEventListener('click', actions.onNext);
    screen.append(next);

    this.open(screen);
    this.modal = true;
    next.focus();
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
