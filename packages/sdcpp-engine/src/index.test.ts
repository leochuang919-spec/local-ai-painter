import { describe, expect, it } from 'vitest';
import { DEFAULT_EDIT_STRENGTH, DEFAULT_PARAMS, type GenerationParams, type JobProgress } from '@lap/engine-api';
import { SdCppEngine, classifyError, guessFamily, parseSeed, type FetchLike } from './index';

/** 模擬 sd-server 的 HTTP 回應，依序回傳每次查詢的工作狀態 */
function fakeServer(opts: {
  jobStates?: object[];
  submit?: { status: number; body: object };
}) {
  const calls: { method: string; url: string; body?: unknown; auth?: string }[] = [];
  const states = [...(opts.jobStates ?? [])];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  const fetch: FetchLike = async (url, init) => {
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      method,
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      auth: headers.Authorization,
    });
    const path = new URL(url).pathname;
    if (path === '/sdcpp/v1/capabilities')
      return json(200, {
        samplers: ['euler_a', 'euler', 'dpm++2m'],
        features_by_mode: { img_gen: { init_image: true, mask_image: true, lora: true, hires: true } },
        limits: { min_width: 64, max_width: 4096, min_height: 64, max_height: 4096, max_batch_count: 16 },
      });
    if (path === '/sdcpp/v1/model-files')
      return json(200, {
        files: [
          { id: 'checkpoints/v1-5-pruned-emaonly-fp16.safetensors', name: 'v1-5-pruned-emaonly-fp16.safetensors', category: 'checkpoints' },
          { id: 'checkpoints/sd_xl_base_1.0.safetensors', name: 'sd_xl_base_1.0.safetensors', category: 'checkpoints' },
          { id: 'loras/x.safetensors', name: 'x.safetensors', category: 'loras' },
        ],
      });
    if (path === '/sdcpp/v1/models/refresh') return json(200, { errors: [] });
    if (path === '/sdcpp/v1/img_gen')
      return opts.submit
        ? json(opts.submit.status, opts.submit.body)
        : json(202, { id: 'job_1', kind: 'img_gen', status: 'queued' });
    if (path === '/sdcpp/v1/jobs/job_1/cancel') {
      states.unshift({ id: 'job_1', status: 'cancelled' });
      return json(200, { cancel_requested: true });
    }
    if (path === '/sdcpp/v1/jobs/job_1') return json(200, states.length > 1 ? states.shift() : states[0]);
    return json(404, { error: 'not found' });
  };
  return { fetch, calls };
}

const params: GenerationParams = {
  ...DEFAULT_PARAMS,
  modelId: 'checkpoints/v1-5-pruned-emaonly-fp16.safetensors',
  prompt: 'a cat',
  seed: 100,
  steps: 4,
  batchCount: 2,
};

const engine = (fetch: FetchLike) =>
  new SdCppEngine({ baseUrl: 'http://127.0.0.1:9999/', apiKey: 'k', fetch, pollIntervalMs: 0 });

describe('SdCppEngine', () => {
  it('maps capabilities and caps batch count', async () => {
    const caps = await engine(fakeServer({}).fetch).getCapabilities();
    expect(caps).toMatchObject({
      backend: 'cpu',
      img2img: true,
      lora: true,
      samplers: ['euler_a', 'euler', 'dpm++2m'],
      maxBatchCount: 8,
      minSize: 64,
      maxSize: 4096,
    });
  });

  it('lists only checkpoints and guesses the family', async () => {
    const models = await engine(fakeServer({}).fetch).listModels();
    expect(models.map((m) => [m.name, m.family])).toEqual([
      ['v1-5-pruned-emaonly-fp16.safetensors', 'sd1'],
      ['sd_xl_base_1.0.safetensors', 'sdxl'],
    ]);
  });

  it('submits a native request, reports progress and returns PNG images', async () => {
    const server = fakeServer({
      jobStates: [
        { id: 'job_1', status: 'queued', progress: { stage: 'queued', pass: 0 } },
        { id: 'job_1', status: 'generating', progress: { stage: 'sampling', pass: 1, completed: 2, total: 4, unit: 'steps' } },
        { id: 'job_1', status: 'generating', progress: { stage: 'sampling', pass: 2, completed: 3, total: 4, unit: 'steps' } },
        {
          id: 'job_1',
          status: 'completed',
          result: {
            output_format: 'png',
            images: [
              { index: 1, b64_json: 'BBBB', generation_info: 'seed: 101' },
              { index: 0, b64_json: 'AAAA', generation_info: 'seed: 100' },
            ],
          },
        },
      ],
    });
    const e = engine(server.fetch);
    await e.listModels();
    const progress: JobProgress[] = [];
    const result = await e.generate(params, (p) => progress.push(p)).result;

    const submit = server.calls.find((c) => c.url.endsWith('/img_gen'));
    expect(submit?.auth).toBe('Bearer k');
    expect(submit?.url).toBe('http://127.0.0.1:9999/sdcpp/v1/img_gen');
    expect(submit?.body).toMatchObject({
      prompt: 'a cat',
      seed: 100,
      batch_count: 2,
      width: 512,
      sample_params: { sample_method: 'euler_a', sample_steps: 4, guidance: { txt_cfg: 7 } },
      output_format: 'png',
      model: { recipe: 'sd1-checkpoint', models: { model: params.modelId } },
    });

    expect(result.status).toBe('completed');
    expect(result.images.map((i) => [i.seed, i.dataUrl])).toEqual([
      [100, 'data:image/png;base64,AAAA'],
      [101, 'data:image/png;base64,BBBB'],
    ]);
    expect(progress.map((p) => [p.status, p.step, p.imageIndex])).toEqual([
      ['queued', 0, 1],
      ['queued', 0, 1],
      ['running', 2, 1],
      ['running', 3, 2],
      ['completed', 4, 2],
    ]);
  });

  it('asks the server to rescan model files', async () => {
    const server = fakeServer({});
    await engine(server.fetch).refreshModels();
    expect(server.calls.at(-1)).toMatchObject({ method: 'POST', url: 'http://127.0.0.1:9999/sdcpp/v1/models/refresh' });
  });

  it('uses the SDXL recipe for SDXL models', async () => {
    const e = engine(fakeServer({}).fetch);
    await e.listModels();
    const body = e.buildRequest({ ...params, modelId: 'checkpoints/sd_xl_base_1.0.safetensors' }, 1);
    expect(body.model).toMatchObject({ recipe: 'sdxl-checkpoint' });
  });

  it('把 LoRA 放在 lora 欄位（sd-server 不解析提示詞裡的標籤）', () => {
    const e = engine(fakeServer({}).fetch);
    expect(e.buildRequest(params, 1).lora).toEqual([]);
    const body = e.buildRequest({ ...params, loras: [{ id: 'a.safetensors', strength: 0.8 }] }, 1);
    expect(body.lora).toEqual([{ path: 'a.safetensors', multiplier: 0.8 }]);
  });

  it('接著改時送出原圖與修改幅度，沒有原圖時不送', () => {
    const e = new SdCppEngine({ baseUrl: 'http://x' });
    expect(e.buildRequest(params, 1)).not.toHaveProperty('init_image');
    const initImage = 'data:image/png;base64,AA==';
    expect(e.buildRequest({ ...params, initImage }, 1)).toMatchObject({ init_image: initImage, strength: DEFAULT_EDIT_STRENGTH });
    expect(e.buildRequest({ ...params, initImage, strength: 0.4 }, 1)).toMatchObject({ strength: 0.4 });
  });

  it('cancels a running job on the server', async () => {
    const server = fakeServer({
      jobStates: [{ id: 'job_1', status: 'generating', progress: { stage: 'sampling', pass: 1, completed: 1, unit: 'steps' } }],
    });
    const e = new SdCppEngine({ baseUrl: 'http://127.0.0.1:9999', fetch: server.fetch, pollIntervalMs: 20 });
    const job = e.generate(params);
    setTimeout(() => job.cancel(), 30);
    const result = await job.result;
    expect(result.status).toBe('cancelled');
    expect(server.calls.some((c) => c.url.endsWith('/jobs/job_1/cancel') && c.method === 'POST')).toBe(true);
  });

  it('maps a failed job to a friendly error code', async () => {
    const server = fakeServer({
      jobStates: [{ id: 'job_1', status: 'failed', error: { code: 'generation_failed', message: 'ggml: failed to allocate buffer' } }],
    });
    const result = await engine(server.fetch).generate(params).result;
    expect(result).toMatchObject({ status: 'failed', error: { code: 'OUT_OF_MEMORY' } });
  });

  it('maps submission errors and unreachable servers', async () => {
    const noModel = fakeServer({ submit: { status: 503, body: { error: 'No current model is configured', code: 'model_not_loaded' } } });
    expect((await engine(noModel.fetch).generate(params).result).error?.code).toBe('MODEL_NOT_FOUND');

    const down: FetchLike = async () => {
      throw new TypeError('fetch failed');
    };
    expect((await engine(down).generate(params).result).error?.code).toBe('ENGINE_UNAVAILABLE');
  });

  it('resolves a random seed before submitting', async () => {
    const server = fakeServer({ jobStates: [{ id: 'job_1', status: 'completed', result: { images: [{ index: 0, b64_json: 'A' }] } }] });
    const e = new SdCppEngine({ baseUrl: 'http://x:1', fetch: server.fetch, pollIntervalMs: 0, random: () => 0.5 });
    const result = await e.generate({ ...params, seed: -1, batchCount: 1 }).result;
    expect(server.calls.find((c) => c.url.endsWith('/img_gen'))?.body).toMatchObject({ seed: 2 ** 31 });
    expect(result.images[0]?.seed).toBe(2 ** 31);
  });
});

describe('helpers', () => {
  it('guesses model families from file names', () => {
    expect(guessFamily('sd_xl_base_1.0.safetensors')).toBe('sdxl');
    expect(guessFamily('juggernautXL_v9.safetensors')).toBe('sdxl');
    expect(guessFamily('v1-5-pruned-emaonly.safetensors')).toBe('sd1');
    expect(guessFamily('dreamshaper_8.safetensors')).toBe('unknown');
  });

  it('精選清單裡每個模型的檔名都能判斷出正確的模型種類', async () => {
    const { models } = (await import('../../../catalog/models.json')).default as {
      models: { id: string; file: string; family: string }[];
    };
    for (const m of models) expect(guessFamily(m.file), m.id).toBe(m.family);
  });

  it('classifies errors', () => {
    expect(classifyError('generation_failed', 'CUDA out of memory')).toBe('OUT_OF_MEMORY');
    expect(classifyError('invalid_model_config', 'x')).toBe('MODEL_NOT_FOUND');
    expect(classifyError('x', 'model probe failed')).toBe('MODEL_INCOMPATIBLE');
    expect(classifyError('generation_failed', 'empty results')).toBe('UNKNOWN');
  });

  it('parses seeds from generation info', () => {
    expect(parseSeed('Steps: 4, Seed: 12345, Size: 256x256')).toBe(12345);
    expect(parseSeed('{"seed": 7}')).toBe(7);
    expect(parseSeed(undefined)).toBeUndefined();
  });
});
