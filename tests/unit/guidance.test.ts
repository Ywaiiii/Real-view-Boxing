import { describe, expect, it } from 'vitest';
import { deriveVisionGuidance } from '../../src/vision/guidance';

describe('deriveVisionGuidance · 无法识别时的指导提示', () => {
  it('未检测到人体：黄色警告并引导站位、光线', () => {
    const guidance = deriveVisionGuidance({ status: 'no-person' });
    expect(guidance).not.toBeNull();
    expect(guidance!.code).toBe('no-person');
    expect(guidance!.tone).toBe('warn');
    expect(guidance!.title).toBe('未检测到人体');
    expect(guidance!.detail).toContain('镜头前');
  });

  it('关键点置信度偏低：按左右手有效性给出具体是哪只手没识别', () => {
    const both = deriveVisionGuidance({
      status: 'low-confidence',
      leftValid: false,
      rightValid: false,
    });
    expect(both?.code).toBe('hands-low');
    expect(both?.tone).toBe('warn');
    expect(both?.title).toBe('双手未识别');

    const leftOnly = deriveVisionGuidance({
      status: 'low-confidence',
      leftValid: true,
      rightValid: false,
    });
    expect(leftOnly?.code).toBe('right-hand-low');
    expect(leftOnly?.title).toBe('右手未识别');

    const rightOnly = deriveVisionGuidance({
      status: 'low-confidence',
      leftValid: false,
      rightValid: true,
    });
    expect(rightOnly?.code).toBe('left-hand-low');
    expect(rightOnly?.title).toBe('左手未识别');

    const body = deriveVisionGuidance({
      status: 'low-confidence',
      leftValid: true,
      rightValid: true,
    });
    expect(body?.code).toBe('body-low');
    expect(body?.tone).toBe('warn');
    expect(body?.title).toBe('躯干关键点不清晰');
  });

  it('追踪中单只手缺失：只给信息级小提示，不阻塞对战', () => {
    const noRight = deriveVisionGuidance({
      status: 'tracking',
      leftValid: true,
      rightValid: false,
    });
    expect(noRight?.code).toBe('right-hand-low');
    expect(noRight?.tone).toBe('info');
    expect(noRight?.title).toBe('仅识别到左手');

    const noLeft = deriveVisionGuidance({
      status: 'tracking',
      leftValid: false,
      rightValid: true,
    });
    expect(noLeft?.code).toBe('left-hand-low');
    expect(noLeft?.tone).toBe('info');
    expect(noLeft?.title).toBe('仅识别到右手');
  });

  it('追踪正常、待机、模型加载、就绪、出错等状态不显示指导提示', () => {
    expect(
      deriveVisionGuidance({ status: 'tracking', leftValid: true, rightValid: true }),
    ).toBeNull();
    expect(deriveVisionGuidance({ status: 'tracking' })).toBeNull();
    expect(deriveVisionGuidance({ status: 'idle' })).toBeNull();
    expect(deriveVisionGuidance({ status: 'model-loading' })).toBeNull();
    expect(deriveVisionGuidance({ status: 'error' })).toBeNull();
    expect(deriveVisionGuidance({ status: 'ready' })).toBeNull();
  });
});
