export const SCENE_WIDTH = 1280;
export const SCENE_HEIGHT = 720;
export const FLOOR_Y = 606;
export const PLAYER_X = 396;
export const OPPONENT_X = 884;
export const FIGHT_SCENE_KEY = 'FightScene';

export interface Vec2 {
  x: number;
  y: number;
}

/** 命中特效 / 飘字的世界坐标锚点（躯干与头部之间） */
export const HIT_ANCHORS: Record<'player' | 'opponent', Vec2> = {
  player: { x: PLAYER_X + 34, y: FLOOR_Y - 214 },
  opponent: { x: OPPONENT_X - 34, y: FLOOR_Y - 214 },
};
