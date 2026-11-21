import '@fontsource/pixelify-sans/400.css';
import '@fontsource/pixelify-sans/600.css';
import '@fontsource/pixelify-sans/700.css';
import '@fontsource/press-start-2p/400.css';
import './ui/stage.css';
import './ui/overlay.css';

import Phaser from 'phaser';
import { createGameConfig, GAME_HEIGHT, GAME_WIDTH } from './game/config';
import { KitchenScene } from './game/scenes/KitchenScene';
import { BootScene } from './game/scenes/BootScene';
import { IntroScene } from './game/scenes/IntroScene';
import { overlay } from './ui/overlay';
import { loadSave, writeSave } from './save/save';
import { audio } from './audio/audio';

// Sound starts with the first key or click; the switches come from the save.
audio.listen();
audio.setSound(loadSave().settings.sound);
audio.setMusic(loadSave().settings.music);
// every button of the menus clicks
document.getElementById('overlay')!.addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('button:not(:disabled)')) audio.sfx('click');
});

// Scale the whole stage (canvas + HUD + overlay) to the window, keeping 16:10.
const stage = document.getElementById('stage') as HTMLDivElement;
function fit(): void {
  const scale = Math.min(window.innerWidth / GAME_WIDTH, window.innerHeight / GAME_HEIGHT);
  stage.style.transform = `scale(${scale})`;
}
window.addEventListener('resize', fit);
fit();

const game = new Phaser.Game(createGameConfig([BootScene, IntroScene, KitchenScene]));

// Esc toggles the pause menu and pauses every scene timer (design doc §2, §7).
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const kitchen = game.scene.getScene('kitchen') as KitchenScene | null;
  // the start screens and the intro have no pause menu
  if (!kitchen || !(game.scene.isActive('kitchen') || game.scene.isPaused('kitchen'))) return;
  if (overlay.isModal()) return;
  if (overlay.isOpen()) {
    overlay.close();
    audio.duck(false);
    game.scene.resume('kitchen');
  } else {
    game.scene.pause('kitchen');
    audio.duck(true);
    overlay.openPauseMenu({
      onResume: () => {
        overlay.close();
        audio.duck(false);
        game.scene.resume('kitchen');
      },
      onRestart: () => {
        overlay.close();
        audio.duck(false);
        game.scene.start('kitchen');
      },
      soundOn: () => loadSave().settings.sound,
      onToggleSound: () => {
        const save = loadSave();
        writeSave({ ...save, settings: { ...save.settings, sound: !save.settings.sound } });
        audio.setSound(!save.settings.sound);
      },
      musicOn: () => loadSave().settings.music,
      onToggleMusic: () => {
        const save = loadSave();
        writeSave({ ...save, settings: { ...save.settings, music: !save.settings.music } });
        audio.setMusic(!save.settings.music);
      },
      // Timer-off mode (design doc §7): no pressure, no tips. The scene re-reads it on resume.
      menu: kitchen.menu(),
      onMap: (back) => kitchen.showMap(back),
      timerOn: () => loadSave().settings.timerEnabled,
      onToggleTimer: () => {
        const save = loadSave();
        writeSave({ ...save, settings: { ...save.settings, timerEnabled: !save.settings.timerEnabled } });
      },
    });
  }
});
