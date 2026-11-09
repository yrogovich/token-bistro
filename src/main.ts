import Phaser from 'phaser';
import { createGameConfig } from './game/config';
import { KitchenScene } from './game/scenes/KitchenScene';
import { BootScene } from './game/scenes/BootScene';
import { overlay } from './ui/overlay';

const game = new Phaser.Game(createGameConfig([BootScene, KitchenScene]));

// Esc toggles the DOM pause menu and pauses every scene timer (design doc §2, §7).
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const kitchen = game.scene.getScene('kitchen');
  if (!kitchen) return;
  if (overlay.isOpen()) {
    overlay.close();
    game.scene.resume('kitchen');
  } else {
    game.scene.pause('kitchen');
    overlay.openPauseMenu({
      onResume: () => {
        overlay.close();
        game.scene.resume('kitchen');
      },
      onRestart: () => {
        overlay.close();
        game.scene.start('kitchen');
      },
    });
  }
});
