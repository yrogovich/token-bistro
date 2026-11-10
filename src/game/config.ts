import Phaser from 'phaser';

export const GAME_WIDTH = 1280;
export const GAME_HEIGHT = 800;

/**
 * The canvas is a fixed 1280×800. Fitting it to the window is done by scaling the whole
 * #stage element in CSS (see main.ts), so the DOM HUD on top scales with it pixel for pixel.
 */
export function createGameConfig(scenes: Phaser.Types.Scenes.SceneType[]): Phaser.Types.Core.GameConfig {
  return {
    type: Phaser.AUTO,
    parent: 'game',
    width: GAME_WIDTH,
    height: GAME_HEIGHT,
    backgroundColor: '#2a1a14',
    pixelArt: true,
    roundPixels: true,
    scale: { mode: Phaser.Scale.NONE },
    scene: scenes,
  };
}
