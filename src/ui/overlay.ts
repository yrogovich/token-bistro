import { renderCard } from './cards';

/**
 * DOM overlay above the Phaser canvas: pause menu, shop, encyclopedia, revelation cards.
 * Text-heavy UI lives here; the kitchen stays pixel-art inside the canvas.
 */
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

  openPauseMenu(actions: { onResume: () => void; onRestart: () => void }): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Пауза'));
    panel.append(button('Продолжить', actions.onResume));
    panel.append(button('Перезапустить уровень', actions.onRestart));
    panel.append(button('Энциклопедия', () => this.openEncyclopedia(() => this.openPauseMenu(actions))));
    this.open(panel);
  }

  /** End of the shift. The shop takes this place once it exists. */
  openShiftEnd(result: { served: number; unhappy: number; total: number }, onRestart: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Смена окончена'));
    panel.append(el('p', 'summary', `Подано ${result.served} из ${result.total}. Недовольных: ${result.unhappy}.`));
    panel.append(button('Ещё раз', onRestart));
    this.open(panel);
    this.modal = true;
  }

  openEncyclopedia(onBack: () => void): void {
    const panel = el('div', 'panel');
    panel.append(el('h1', '', 'Энциклопедия'));
    for (const id of ['clear', 'compact']) {
      panel.append(button(id, () => this.openCard(id, () => this.openEncyclopedia(onBack))));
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
