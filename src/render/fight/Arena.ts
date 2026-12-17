import type { GameObjects, Scene } from 'phaser';
import type { FighterSnapshot } from '../../game/core/types';
import { FLOOR_Y, OPPONENT_X, PLAYER_X, SCENE_HEIGHT, SCENE_WIDTH } from './layout';
import { TEXTURE_KEYS, createSceneTextures } from './textures';

interface RopeStyle {
  y: number;
  width: number;
  color: number;
  alpha: number;
  highlight: number;
}

const FRONT_ROPES: RopeStyle[] = [
  { y: 642, width: 11, color: 0x9f2925, alpha: 0.95, highlight: 0xf0685c },
  { y: 674, width: 9, color: 0x9a9286, alpha: 0.72, highlight: 0xe2dbcf },
  { y: 706, width: 11, color: 0x8d2521, alpha: 0.92, highlight: 0xe05a50 },
];

export class Arena {
  private readonly shadows: GameObjects.Graphics;

  constructor(scene: Scene) {
    createSceneTextures(scene);

    scene.add.image(SCENE_WIDTH / 2, SCENE_HEIGHT / 2, TEXTURE_KEYS.backdrop).setDepth(0);

    this.shadows = scene.add.graphics().setDepth(12);
    this.drawFrontRopes(scene);

    scene.add.image(SCENE_WIDTH / 2, SCENE_HEIGHT / 2, TEXTURE_KEYS.vignette).setDepth(46);
  }

  updateShadows(
    player: FighterSnapshot,
    opponent: FighterSnapshot,
    animTime: number,
    motion: boolean,
  ): void {
    const g = this.shadows;
    g.clear();
    this.drawShadow(g, PLAYER_X, player, animTime, motion, true);
    this.drawShadow(g, OPPONENT_X, opponent, animTime, motion, false);
  }

  private drawShadow(
    g: GameObjects.Graphics,
    x: number,
    fighter: FighterSnapshot,
    animTime: number,
    motion: boolean,
    facingRight: boolean,
  ): void {
    const breathe = motion ? Math.sin(animTime * 2.3) * 3 : 0;
    const ko = fighter.state === 'ko';
    const y = FLOOR_Y + 6;

    if (ko) {
      // 倒地后身体向后展开，影子跟着拉长
      const dir = facingRight ? -1 : 1;
      g.fillStyle(0x000000, 0.32);
      g.fillEllipse(x + dir * 96, y + 6, 286, 34);
      g.fillStyle(0x000000, 0.42);
      g.fillEllipse(x, y, 150 + breathe, 26);
      return;
    }

    const dodge = fighter.dodge;
    let shift = 0;
    if (dodge) {
      const p = Math.min(1, Math.max(0, dodge.elapsedMs / Math.max(1, dodge.totalMs)));
      const env = Math.sin(Math.PI * p) * (motion ? 1 : 0.6);
      if (dodge.direction === 'left') shift = -46 * env * (facingRight ? 1 : -1);
      else if (dodge.direction === 'right') shift = 30 * env * (facingRight ? 1 : -1);
    }

    g.fillStyle(0x000000, 0.5);
    g.fillEllipse(x + shift, y, 172 + breathe, 30);
    g.fillStyle(0x000000, 0.3);
    g.fillEllipse(x + shift, y + 2, 226 + breathe, 40);
  }

  private drawFrontRopes(scene: Scene): void {
    const g = scene.add.graphics().setDepth(40);

    for (const rope of FRONT_ROPES) {
      g.lineStyle(rope.width + 7, 0x000000, 0.5);
      g.lineBetween(-30, rope.y + 11, SCENE_WIDTH + 30, rope.y + 4);
      g.lineStyle(rope.width, rope.color, rope.alpha);
      g.lineBetween(-30, rope.y - 9, SCENE_WIDTH + 30, rope.y + 2);
      g.lineStyle(2, rope.highlight, 0.42);
      g.lineBetween(-30, rope.y - 9 - rope.width * 0.26, SCENE_WIDTH + 30, rope.y + 2 - rope.width * 0.26);
    }

    // 前景两侧的角垫，制造画框景深
    g.fillStyle(0x8f1f1c, 1);
    g.fillRoundedRect(-50, 548, 78, 200, 16);
    g.fillStyle(0xe0483f, 0.42);
    g.fillRoundedRect(-50, 548, 22, 200, 12);
    g.fillStyle(0x000000, 0.3);
    g.fillRect(14, 560, 12, 180);

    g.fillStyle(0xa8741e, 1);
    g.fillRoundedRect(SCENE_WIDTH - 28, 548, 78, 200, 16);
    g.fillStyle(0xffd27a, 0.4);
    g.fillRoundedRect(SCENE_WIDTH - 28, 548, 22, 200, 12);
    g.fillStyle(0x000000, 0.3);
    g.fillRect(SCENE_WIDTH - 26, 560, 12, 180);
  }
}
