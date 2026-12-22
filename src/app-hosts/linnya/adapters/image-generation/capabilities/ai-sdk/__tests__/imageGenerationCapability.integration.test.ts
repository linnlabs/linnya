import { z } from 'zod';
import { describe, expect, it, vi } from 'vitest';
import {
  IMAGE_GENERATION_CAPABILITY_IDS,
  buildModelImageGenerationRoute,
  parseModelImageGenerationRoute,
} from '@app/schemas/model-inference';
import { generateImageWithAiSdk } from '../orchestration/generateImageWithAiSdk';
import { describeAiSdkImageModel } from '../registry/createAiSdkImageModel';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const TINY_PNG = new Uint8Array(Buffer.from(TINY_PNG_BASE64, 'base64'));

const CompatibleBodySchema = z
  .object({
    model: z.string(),
    prompt: z.string(),
    n: z.number(),
    size: z.string(),
    response_format: z.string(),
  })
  .passthrough();

const GoogleBodySchema = z.object({
  contents: z.array(z.object({
    role: z.string(),
    parts: z.array(z.union([
      z.object({ text: z.string() }),
      z.object({ inlineData: z.object({ mimeType: z.string(), data: z.string() }) }),
    ])),
  })),
  generationConfig: z.object({
    responseModalities: z.array(z.string()),
    imageConfig: z.object({ aspectRatio: z.string() }).optional(),
  }).passthrough(),
}).passthrough();

const XaiBodySchema = z.object({
  model: z.string(),
  prompt: z.string(),
  n: z.number(),
  response_format: z.string(),
  aspect_ratio: z.string().optional(),
  images: z.array(z.object({ url: z.string(), type: z.literal('image_url') })).optional(),
}).strict();

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function compatibleRoute(endpointId: string, endpointModelId: string, baseUrl: string) {
  return parseModelImageGenerationRoute({
    api_surface: 'openai_images_generations',
    capability_id: IMAGE_GENERATION_CAPABILITY_IDS.OPENAI_COMPATIBLE,
    endpoint_id: endpointId,
    endpoint_model_id: endpointModelId,
    base_url: baseUrl,
    auth_profile: 'bearer',
    response_format: 'b64_json',
    max_images_per_call: 1,
  });
}

describe('AI SDK image generation capability', () => {
  it('通过官方 compatible image model 发送 bearer/b64_json，并按 n 拆分已声明的调用', async () => {
    const bodies: unknown[] = [];
    const controlledFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://provider.example/v1/images/generations');
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer image-secret');
      expect(headers.get('chatgpt-account-id')).toBe('upstream-account');
      expect(headers.get('originator')).toBe('linnya');
      if (typeof init?.body !== 'string') throw new Error('expected JSON request body');
      bodies.push(JSON.parse(init.body));
      return jsonResponse({ data: [{ b64_json: TINY_PNG_BASE64 }] });
    });

    const result = await generateImageWithAiSdk(
      {
        route: compatibleRoute('volcengine', 'seedream-model', 'https://provider.example/v1/'),
        apiKey: 'image-secret',
        headers: {
          'chatgpt-account-id': 'upstream-account',
          originator: 'linnya',
        },
      },
      {
        purpose: 'fixture.call',
        modelId: 'catalog-image-model',
        prompt: '海边的风力发电机',
        shape: { kind: 'size', size: '2K' },
        count: 2,
      },
      { fetch: controlledFetch }
    );

    expect(controlledFetch).toHaveBeenCalledTimes(2);
    const expectedBody = {
      model: 'seedream-model',
      prompt: '海边的风力发电机',
      n: 1,
      size: '2K',
      response_format: 'b64_json',
    };
    expect(bodies.map(body => CompatibleBodySchema.parse(body))).toEqual([expectedBody, expectedBody]);
    expect(result.images).toHaveLength(2);
    expect(result.images.every(image => image.bytes.byteLength > 0)).toBe(true);
  });

  it('Provider 失败时 maxRetries=0，只发出一次请求', async () => {
    const controlledFetch: typeof fetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: { message: 'sensitive provider body' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        })
    );
    await expect(
      generateImageWithAiSdk(
        {
          route: compatibleRoute('volcengine', 'seedream-model', 'https://provider.example/v1'),
          apiKey: 'image-secret',
        },
        {
          purpose: 'fixture.call',
          modelId: 'catalog-image-model',
          prompt: '测试图片',
          shape: { kind: 'size', size: '2048x2048' },
          count: 1,
        },
        { fetch: controlledFetch }
      )
    ).rejects.toBeDefined();
    expect(controlledFetch).toHaveBeenCalledTimes(1);
  });

  it('按 ChatGPT 订阅路由调用 Codex backend 图片端点', async () => {
    const controlledFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://chatgpt.com/backend-api/codex/images/generations');
      const headers = new Headers(init?.headers);
      expect(headers.get('authorization')).toBe('Bearer oauth-access-token');
      expect(headers.get('chatgpt-account-id')).toBe('upstream-account');
      expect(headers.get('originator')).toBe('linnya');
      if (typeof init?.body !== 'string') throw new Error('expected JSON request body');
      expect(CompatibleBodySchema.parse(JSON.parse(init.body))).toEqual({
        model: 'gpt-image-2',
        prompt: '生成一张简洁的几何海报',
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json',
      });
      return jsonResponse({ data: [{ b64_json: TINY_PNG_BASE64 }] });
    });

    const result = await generateImageWithAiSdk(
      {
        route: compatibleRoute('chatgpt-subscription', 'gpt-image-2', 'https://chatgpt.com/backend-api/codex'),
        apiKey: 'oauth-access-token',
        headers: {
          'chatgpt-account-id': 'upstream-account',
          originator: 'linnya',
        },
      },
      {
        purpose: 'fixture.call',
        modelId: 'chatgpt-subscription-gpt-image-2',
        prompt: '生成一张简洁的几何海报',
        shape: { kind: 'size', size: '1024x1024' },
        count: 1,
      },
      { fetch: controlledFetch }
    );

    expect(result.model).toBe('gpt-image-2');
    expect(result.images).toHaveLength(1);
  });

  it('OpenAI 正式接入：纯文本走 generations，带参考图改走 multipart edits', async () => {
    const route = buildModelImageGenerationRoute({
      profile_id: 'openai_image_generation',
      endpoint_id: 'openai-api.images',
      endpoint_model_id: 'gpt-image-1.5',
      base_url: 'https://openai.example/v1',
    });
    const seen: { url: string; body: unknown }[] = [];
    const controlledFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer openai-secret');
      const body = init?.body;
      seen.push({
        url: String(input),
        body: body instanceof FormData
          ? {
              model: body.get('model'),
              imageFields: [...body.keys()].filter(key => key.startsWith('image')),
              imageCount: body.getAll('image[]').length,
            }
          : typeof body === 'string' ? JSON.parse(body) : null,
      });
      return jsonResponse({ data: [{ b64_json: TINY_PNG_BASE64 }] });
    });

    await generateImageWithAiSdk(
      { route, apiKey: 'openai-secret' },
      { purpose: 'fixture.call', modelId: 'openai-gpt-image', prompt: '一只纸鹤', shape: { kind: 'size', size: '1536x1024' }, count: 1 },
      { fetch: controlledFetch }
    );
    await generateImageWithAiSdk(
      { route, apiKey: 'openai-secret' },
      {
        purpose: 'fixture.call',
        modelId: 'openai-gpt-image',
        prompt: '把两张图里的纸鹤放到同一张桌上',
        shape: { kind: 'size', size: '1024x1024' },
        count: 1,
        referenceImages: [TINY_PNG, TINY_PNG],
      },
      { fetch: controlledFetch }
    );

    expect(seen).toEqual([
      {
        url: 'https://openai.example/v1/images/generations',
        body: expect.objectContaining({ model: 'gpt-image-1.5', prompt: '一只纸鹤', n: 1, size: '1536x1024' }),
      },
      {
        url: 'https://openai.example/v1/images/edits',
        body: { model: 'gpt-image-1.5', imageFields: ['image[]', 'image[]'], imageCount: 2 },
      },
    ]);
  });

  it('Google 正式接入：Gemini 用 generateContent，宽高比进 imageConfig，参考图成为 inlineData', async () => {
    const route = buildModelImageGenerationRoute({
      profile_id: 'google_image_generation',
      endpoint_id: 'google.images',
      endpoint_model_id: 'gemini-2.5-flash-image',
      base_url: 'https://gemini.example/v1beta',
    });
    const bodies: z.infer<typeof GoogleBodySchema>[] = [];
    const controlledFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://gemini.example/v1beta/models/gemini-2.5-flash-image:generateContent');
      expect(new Headers(init?.headers).get('x-goog-api-key')).toBe('google-secret');
      if (typeof init?.body !== 'string') throw new Error('expected JSON request body');
      bodies.push(GoogleBodySchema.parse(JSON.parse(init.body)));
      return jsonResponse({
        candidates: [{
          content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_BASE64 } }] },
          finishReason: 'STOP',
        }],
      });
    });

    const result = await generateImageWithAiSdk(
      { route, apiKey: 'google-secret' },
      {
        purpose: 'fixture.call',
        modelId: 'google-gemini-image',
        prompt: '沿用参考图的配色画一张横幅',
        shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
        count: 2,
        referenceImages: [TINY_PNG],
      },
      { fetch: controlledFetch }
    );

    // Gemini 单次只出一张，n=2 由 AI SDK 拆成两次请求。
    expect(controlledFetch).toHaveBeenCalledTimes(2);
    expect(result.images).toHaveLength(2);
    for (const body of bodies) {
      expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
      expect(body.generationConfig.imageConfig).toEqual({ aspectRatio: '16:9' });
      expect(body.contents[0].parts).toEqual([
        { text: '沿用参考图的配色画一张横幅' },
        { inlineData: { mimeType: 'image/png', data: TINY_PNG_BASE64 } },
      ]);
    }
  });

  it('xAI 正式接入：宽高比写 aspect_ratio，多张参考图以 data URL 走 JSON edits', async () => {
    const route = buildModelImageGenerationRoute({
      profile_id: 'xai_image_generation',
      endpoint_id: 'xai.images',
      endpoint_model_id: 'grok-imagine-image',
      base_url: 'https://xai.example/v1',
    });
    const controlledFetch: typeof fetch = vi.fn(async (input, init) => {
      expect(String(input)).toBe('https://xai.example/v1/images/edits');
      expect(new Headers(init?.headers).get('authorization')).toBe('Bearer xai-secret');
      if (typeof init?.body !== 'string') throw new Error('expected JSON request body');
      expect(XaiBodySchema.parse(JSON.parse(init.body))).toEqual({
        model: 'grok-imagine-image',
        prompt: '两只纸鹤并排',
        n: 1,
        response_format: 'b64_json',
        aspect_ratio: '3:2',
        images: [
          { url: `data:image/png;base64,${TINY_PNG_BASE64}`, type: 'image_url' },
          { url: `data:image/png;base64,${TINY_PNG_BASE64}`, type: 'image_url' },
        ],
      });
      return jsonResponse({ data: [{ b64_json: TINY_PNG_BASE64 }] });
    });

    const result = await generateImageWithAiSdk(
      { route, apiKey: 'xai-secret' },
      {
        purpose: 'fixture.call',
        modelId: 'xai-grok-image',
        prompt: '两只纸鹤并排',
        shape: { kind: 'aspect_ratio', aspectRatio: '3:2' },
        count: 1,
        referenceImages: [TINY_PNG, TINY_PNG],
      },
      { fetch: controlledFetch }
    );

    expect(controlledFetch).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ model: 'grok-imagine-image', images: [expect.anything()] });
  });

  it('参考图能力只认上游 package 的明确声明', () => {
    const build = (
      profile_id: 'openai_image_generation' | 'google_image_generation' | 'xai_image_generation',
      endpoint_model_id: string
    ) => buildModelImageGenerationRoute({ profile_id, endpoint_id: 'e', endpoint_model_id, base_url: 'https://x.example' });

    expect(describeAiSdkImageModel(build('openai_image_generation', 'gpt-image-1.5')).referenceImages).toBe(true);
    expect(describeAiSdkImageModel(build('google_image_generation', 'gemini-2.5-flash-image')).referenceImages).toBe(true);
    expect(describeAiSdkImageModel(build('xai_image_generation', 'grok-imagine-image')).referenceImages).toBe(true);
    // 上游没列进参考图清单的 Gemini id 不暴露参考图，宁可少一个参数也不让 Agent 传了被忽略。
    expect(describeAiSdkImageModel(build('google_image_generation', 'gemini-3-pro-image')).referenceImages).toBe(false);
    // 通用兼容接口没有模型声明。
    expect(
      describeAiSdkImageModel(compatibleRoute('volcengine', 'seedream-model', 'https://x.example')).referenceImages
    ).toBe(false);
  });
});
