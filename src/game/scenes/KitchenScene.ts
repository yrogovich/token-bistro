import Phaser from 'phaser';
import { getLevel } from '@/content/loadLevel';
import type { Level, Station } from '@/content/schema';
import { emptyTable, speedMultiplier, status, used, type TableState } from '@/rules/table';

const STATION_COLORS: Record<Station['kind'], number> = {
  window: 0x6fa8dc,
  pantry: 0x8e7cc3,
  table: 0xc27c0e,
  stove: 0xcc4125,
  trash: 0x666666,
  'upgrade-slot': 0x3d3d55,
  'back-room': 0x2b2b3a,
};

/**
 * Walking skeleton of the kitchen: grid, station rectangles, chef moving with WASD.
 * Everything here is placeholder art; game rules live in src/rules and are only *called* from scenes.
 */
export class KitchenScene extends Phaser.Scene {
  private level!: Level;
  private chef!: Phaser.GameObjects.Rectangle;
  private keys!: Record<'W' | 'A' | 'S' | 'D' | 'E', Phaser.Input.Keyboard.Key>;
  private table: TableState = emptyTable();
  private hud!: Phaser.GameObjects.Text;

  constructor() {
    super('kitchen');
  }

  init(data: { levelId?: string }): void {
    this.level = getLevel(data.levelId ?? 'level-1');
    this.table = emptyTable();
  }

  create(): void {
    const { cols, rows, cell } = this.level.grid;

    // Floor grid
    const g = this.add.graphics();
    g.lineStyle(1, 0x2e2a40, 1);
    for (let x = 0; x <= cols; x++) g.lineBetween(x * cell, 0, x * cell, rows * cell);
    for (let y = 0; y <= rows; y++) g.lineBetween(0, y * cell, cols * cell, y * cell);

    // Stations
    for (const s of this.level.stations) {
      const { x, y, w, h } = s.rect;
      const rect = this.add
        .rectangle(x * cell, y * cell, w * cell, h * cell, STATION_COLORS[s.kind], s.locked ? 0.35 : 0.9)
        .setOrigin(0, 0)
        .setStrokeStyle(2, 0x000000, 0.4);
      rect.setData('station', s);
      this.add
        .text(x * cell + 4, y * cell + 4, s.id, { fontSize: '12px', color: '#ffffff', fontFamily: 'monospace' })
        .setAlpha(0.8);
    }

    // Chef (placeholder: orange square with a white "hat")
    this.chef = this.add.rectangle(16 * cell, 14 * cell, cell * 0.8, cell * 0.8, 0xf28c28).setOrigin(0.5, 0.5);
    this.add.rectangle(0, 0, 1, 1, 0xffffff).setVisible(false); // keeps graphics batch warm; harmless

    this.keys = this.input.keyboard!.addKeys('W,A,S,D,E') as typeof this.keys;

    this.hud = this.add.text(8, rows * cell - 24, '', { fontSize: '14px', color: '#ffffff', fontFamily: 'monospace' });
    this.updateHud();
  }

  update(_time: number, delta: number): void {
    const baseSpeed = 220; // px per second, tuned later
    const speed = baseSpeed * speedMultiplier(this.table, this.level.table);
    const step = (speed * delta) / 1000;

    let dx = 0;
    let dy = 0;
    if (this.keys.W.isDown) dy -= 1;
    if (this.keys.S.isDown) dy += 1;
    if (this.keys.A.isDown) dx -= 1;
    if (this.keys.D.isDown) dx += 1;
    if (dx !== 0 || dy !== 0) {
      const len = Math.hypot(dx, dy);
      this.chef.x = Phaser.Math.Clamp(this.chef.x + (dx / len) * step, 0, this.level.grid.cols * this.level.grid.cell);
      this.chef.y = Phaser.Math.Clamp(this.chef.y + (dy / len) * step, 0, this.level.grid.rows * this.level.grid.cell);
    }

    if (Phaser.Input.Keyboard.JustDown(this.keys.E)) {
      const station = this.stationUnderChef();
      if (station) this.interact(station);
    }
  }

  private stationUnderChef(): Station | undefined {
    const { cell } = this.level.grid;
    const cx = Math.floor(this.chef.x / cell);
    const cy = Math.floor(this.chef.y / cell);
    return this.level.stations.find(
      (s) => cx >= s.rect.x - 1 && cx <= s.rect.x + s.rect.w && cy >= s.rect.y - 1 && cy <= s.rect.y + s.rect.h,
    );
  }

  private interact(station: Station): void {
    // TODO: pick up / put down / use. For now just prove the loop works.
    console.log('interact', station.id);
    this.updateHud();
  }

  private updateHud(): void {
    const n = used(this.table);
    const cap = this.level.table.capacity;
    const st = status(this.table, this.level.table);
    this.hud.setText(`table ${n}/${cap} [${st}]   WASD move · E act · Esc menu`);
  }
}
