import Phaser from 'phaser';
import introData from '@content/intro.json';
import { loadSave, writeSave } from '@/save/save';
import { t } from '@/i18n/i18n';
import { overlay } from '@/ui/overlay';
import { audio } from '@/audio/audio';

/**
 * The backstory, before the first shift: a few still scenes from the game's own art with the chef
 * as the player dressed him, a line of caption under each (content/intro.json). Any key or a click
 * goes on; "skip" goes straight to the first shift.
 */

interface Panel {
  bg: string;
  chef: { x: number; y: number; anim: string };
  text: string;
  final?: boolean;
}

const PANELS = introData as Panel[];
/** The chef's frame: body centred on art x=16 of 48, feet at the bottom (as in the kitchen). */
const ORIGIN = { x: 16 / 48, y: 41 / 42 };

export class IntroScene extends Phaser.Scene {
  private step = 0;
  private layer!: Phaser.GameObjects.Container;
  private tipsTimer?: Phaser.Time.TimerEvent;

  constructor() {
    super('intro');
  }

  preload(): void {
    if (!this.textures.exists('map-art')) this.load.svg('map-art', 'assets/map-bg.svg', { width: 1278, height: 798 });
  }

  create(): void {
    audio.music('intro');
    this.step = 0;
    this.layer = this.add.container(0, 0);
    this.input.keyboard?.on('keydown', (e: KeyboardEvent) => {
      if (['Enter', ' ', 'e', 'E', 'ArrowRight'].includes(e.key)) this.next();
    });
    this.show();
  }

  private show(): void {
    const panel = PANELS[this.step]!;
    this.layer.removeAll(true);
    this.tipsTimer?.remove();
    const bg = this.add.image(panel.bg === 'map-art' ? 1 : 0, panel.bg === 'map-art' ? 1 : 0, panel.bg).setOrigin(0, 0);
    // a dusk over the scene, so the chef and the caption stand out
    const dusk = this.add.rectangle(0, 0, 1280, 800, 0x120a07, 0.25).setOrigin(0, 0);
    const chef = this.add.sprite(panel.chef.x, panel.chef.y, 'chef', 0).setOrigin(ORIGIN.x, ORIGIN.y);
    chef.play(panel.chef.anim);
    // the coins over the pan fly again and again
    if (panel.chef.anim === 'tips') {
      audio.sfx('coins');
      this.tipsTimer = this.time.addEvent({ delay: 1600, loop: true, callback: () => chef.play('tips') });
    }
    this.layer.add([bg, dusk, chef]);
    this.cameras.main.fadeIn(450, 18, 10, 7);
    const name = loadSave().look.name || t('Шеф');
    overlay.openCaption({
      text: t(panel.text, { name }),
      step: this.step + 1,
      of: PANELS.length,
      final: !!panel.final,
      onNext: () => this.next(),
      onSkip: () => this.finish(),
    });
  }

  private next(): void {
    if (this.step >= PANELS.length - 1) return this.finish();
    this.step++;
    this.cameras.main.fadeOut(250, 18, 10, 7);
    this.cameras.main.once(Phaser.Cameras.Scene2D.Events.FADE_OUT_COMPLETE, () => this.show());
  }

  private finish(): void {
    this.tipsTimer?.remove();
    writeSave({ ...loadSave(), started: true });
    overlay.close();
    this.scene.start('kitchen', { levelId: 'level-1', shift: 1 });
  }
}
