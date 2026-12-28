import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PARAMS,
  resolveSeed,
  seedForImage,
  validateParams,
  type EngineCapabilities,
  type GenerationParams,
} from './index';

const caps: EngineCapabilities = {
  backend: 'mock',
  txt2img: true,
  img2img: false,
  inpaint: false,
  lora: false,
  upscale: false,
  samplers: ['euler_a', 'euler'],
  maxBatchCount: 4,
  sizeMultiple: 64,
  minSize: 256,
  maxSize: 2048,
};

const valid: GenerationParams = { ...DEFAULT_PARAMS, modelId: 'sd15', prompt: 'a cat' };

describe('validateParams', () => {
  it('accepts default params with a prompt and model', () => {
    expect(validateParams(valid, caps)).toEqual([]);
  });

  it('requires prompt and model', () => {
    const issues = validateParams({ ...valid, prompt: '   ', modelId: '' }, caps);
    expect(issues).toContainEqual({ field: 'prompt', code: 'REQUIRED' });
    expect(issues).toContainEqual({ field: 'modelId', code: 'REQUIRED' });
  });

  it('rejects sizes that are not multiples or out of range', () => {
    const issues = validateParams({ ...valid, width: 500, height: 4096 }, caps);
    expect(issues).toContainEqual({ field: 'width', code: 'NOT_MULTIPLE', multiple: 64 });
    expect(issues).toContainEqual({ field: 'height', code: 'OUT_OF_RANGE', min: 256, max: 2048 });
  });

  it('rejects out-of-range steps, cfg, batch and non-integer steps', () => {
    expect(validateParams({ ...valid, steps: 0 }, caps)[0]?.code).toBe('OUT_OF_RANGE');
    expect(validateParams({ ...valid, steps: 2.5 }, caps)[0]?.code).toBe('NOT_INTEGER');
    expect(validateParams({ ...valid, cfgScale: 31 }, caps)[0]?.field).toBe('cfgScale');
    expect(validateParams({ ...valid, cfgScale: 7.5 }, caps)).toEqual([]);
    expect(validateParams({ ...valid, batchCount: 5 }, caps)[0]?.field).toBe('batchCount');
  });

  it('接著改：引擎要支援，幅度在 0 到 1 之間', () => {
    const p = { ...valid, initImage: 'data:image/png;base64,AA==' };
    const able = { ...caps, img2img: true };
    expect(validateParams(p, caps)).toEqual([{ field: 'initImage', code: 'UNSUPPORTED' }]);
    expect(validateParams(p, able)).toEqual([]);
    expect(validateParams({ ...p, strength: 1.5 }, able)[0]?.field).toBe('strength');
  });

  it('rejects samplers the engine does not support', () => {
    expect(validateParams({ ...valid, sampler: 'dpm++2m' }, caps)).toEqual([
      { field: 'sampler', code: 'UNSUPPORTED' },
    ]);
  });
});

describe('LoRA', () => {
  it('檢查強度範圍，並擋下不支援 LoRA 的引擎', () => {
    const loras = [{ id: 'a.safetensors', strength: 0.8 }];
    expect(validateParams({ ...valid, loras }, { ...caps, lora: true })).toEqual([]);
    expect(validateParams({ ...valid, loras }, { ...caps, lora: false })[0]).toEqual({ field: 'loras', code: 'UNSUPPORTED' });
    const tooStrong = [{ id: 'a.safetensors', strength: 3 }];
    expect(validateParams({ ...valid, loras: tooStrong }, { ...caps, lora: true })[0]?.code).toBe('OUT_OF_RANGE');
  });
});

describe('seeds', () => {
  it('keeps a fixed seed and randomises -1', () => {
    expect(resolveSeed(42)).toBe(42);
    expect(resolveSeed(-1, () => 0.5)).toBe(2 ** 31);
  });

  it('increments the seed per image and wraps around', () => {
    expect(seedForImage(10, 2)).toBe(12);
    expect(seedForImage(2 ** 32 - 1, 1)).toBe(0);
  });
});
