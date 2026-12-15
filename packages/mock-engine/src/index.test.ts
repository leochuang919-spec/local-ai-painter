import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS, type GenerationParams, type JobProgress } from '@lap/engine-api';
import { MockEngine, hash32, renderMockImage } from './index';

const params: GenerationParams = {
  ...DEFAULT_PARAMS,
  modelId: 'mock-sd15',
  prompt: '一隻貓 <tag> & "quote"',
  steps: 3,
  seed: 1234,
};

const fast = () => new MockEngine({ stepDelayMs: 0, now: () => new Date('2026-01-01T00:00:00Z') });

describe('MockEngine', () => {
  it('reports capabilities and models', async () => {
    const engine = fast();
    expect((await engine.getCapabilities()).backend).toBe('mock');
    expect((await engine.listModels()).map((m) => m.id)).toEqual(['mock-sd15', 'mock-sdxl']);
  });

  it('generates one image per batch item with incrementing seeds', async () => {
    const progress: JobProgress[] = [];
    const job = fast().generate({ ...params, batchCount: 2 }, (p) => progress.push(p));
    const result = await job.result;

    expect(result.status).toBe('completed');
    expect(result.images.map((i) => i.seed)).toEqual([1234, 1235]);
    expect(result.images[0]?.dataUrl.startsWith('data:image/svg+xml')).toBe(true);
    expect(result.images[0]?.params.seed).toBe(1234);
    // queued + 3 steps × 2 images + completed
    expect(progress).toHaveLength(8);
    expect(progress.at(-1)).toMatchObject({ status: 'completed', imageIndex: 2, imageCount: 2 });
  });

  it('is deterministic for the same seed and prompt', async () => {
    const a = await fast().generate(params).result;
    const b = await fast().generate(params).result;
    expect(a.images[0]?.dataUrl).toBe(b.images[0]?.dataUrl);
    const c = await fast().generate({ ...params, seed: 99 }).result;
    expect(c.images[0]?.dataUrl).not.toBe(a.images[0]?.dataUrl);
  });

  it('resolves a random seed when seed is -1', async () => {
    const engine = new MockEngine({ stepDelayMs: 0, random: () => 0.25 });
    const result = await engine.generate({ ...params, seed: -1 }).result;
    expect(result.images[0]?.seed).toBe(2 ** 30);
  });

  it('can be cancelled mid-job', async () => {
    const engine = new MockEngine({ stepDelayMs: 20 });
    const job = engine.generate({ ...params, steps: 50 });
    setTimeout(() => job.cancel(), 30);
    const result = await job.result;
    expect(result.status).toBe('cancelled');
    expect(result.images).toEqual([]);
  });

  it('injects errors', async () => {
    const engine = new MockEngine({ stepDelayMs: 0, failWith: 'OUT_OF_MEMORY', failAtStep: 2 });
    const result = await engine.generate(params).result;
    expect(result).toMatchObject({ status: 'failed', error: { code: 'OUT_OF_MEMORY' } });
  });

  it('fails invalid params and unknown models without throwing', async () => {
    expect((await fast().generate({ ...params, prompt: '' }).result).error?.code).toBe(
      'INVALID_PARAMS',
    );
    expect((await fast().generate({ ...params, modelId: 'nope' }).result).error?.code).toBe(
      'MODEL_NOT_FOUND',
    );
  });
});

describe('renderMockImage', () => {
  it('escapes prompt text and embeds the size', () => {
    const svg = decodeURIComponent(renderMockImage({ ...params, width: 768, height: 512 }, 1));
    expect(svg).toContain('width="768" height="512"');
    expect(svg).not.toContain('<tag>');
    expect(svg).toContain('&#60;tag&#62;');
  });

  it('hash32 is stable', () => {
    expect(hash32('abc')).toBe(hash32('abc'));
    expect(hash32('abc')).not.toBe(hash32('abd'));
  });
});
