import Phaser from 'phaser';

/** Loads assets, then hands over to the kitchen. Placeholder art for now (design doc §9). */
export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  preload(): void {
    // Sprite sheets land in /public/assets via `npm run sprites`.
    // this.load.spritesheet('chef', 'assets/chef.png', { frameWidth: 48, frameHeight: 42 });
  }

  create(): void {
    this.scene.start('kitchen', { levelId: 'level-1' });
  }
}
