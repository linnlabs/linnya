import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildModelImageGenerationRoute, IMAGE_GENERATION_CAPABILITY_IDS } from '@app/schemas/model-inference';
import Database from 'better-sqlite3';
import { ToolCallIdSchema } from '@linnlabs/linnkit/contracts';
import { deriveConversationWorkDirectoryIdentity } from 'src/domains/conversation-files';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import { createNodePhysicalFileReader } from 'src/app-hosts/linnya/adapters/file-read';
import { generateAndPublishImages } from 'src/app-hosts/linnya/application/image-generation';
import { getRunCostSchemaProviders } from 'src/app-hosts/linnya/adapters/token-accounting/schema-providers';
import { GenerateImageTool } from '../GenerateImageTool';
import type { ToolContext } from '../../types';

vi.mock('src/app-hosts/linnya/application/image-generation', async importOriginal => ({
  ...(await importOriginal<typeof import('src/app-hosts/linnya/application/image-generation')>()),
  generateAndPublishImages: vi.fn(),
}));

const database = new Database(':memory:');
for (const provider of getRunCostSchemaProviders()) for (const ddl of provider.getSchema()) database.exec(ddl);
afterAll(() => database.close());

const generateImages = vi.mocked(generateAndPublishImages);
const conversationId = 'conversation-reference-images';

function geminiModel(): ModelConfig {
  return {
    id: 'google-gemini-image',
    model_name: 'gemini-2.5-flash-image',
    catalog_source: 'default',
    credential_reference: { kind: 'environment_variable', environment_variable: 'GOOGLE_API_KEY' },
    capabilities: ['image_generation'],
    ui_visibility: ['image_generation'],
    display_name: 'Gemini Image',
    description: '',
    image_generation_route: buildModelImageGenerationRoute({
      profile_id: 'google_image_generation',
      endpoint_id: 'google.images',
      endpoint_model_id: 'gemini-2.5-flash-image',
      base_url: 'https://gemini.example/v1beta',
    }),
    image_generation: { allowed_aspect_ratios: ['1:1', '16:9', '9:16'] },
  };
}

function compatibleModel(): ModelConfig {
  return {
    id: 'custom-seedream',
    model_name: 'seedream-model',
    catalog_source: 'default',
    credential_reference: { kind: 'environment_variable', environment_variable: 'IMAGE_API_KEY' },
    capabilities: ['image_generation'],
    ui_visibility: ['image_generation'],
    display_name: 'Seedream',
    description: '',
    image_generation_route: {
      api_surface: 'openai_images_generations',
      capability_id: IMAGE_GENERATION_CAPABILITY_IDS.OPENAI_COMPATIBLE,
      endpoint_id: 'volcengine',
      endpoint_model_id: 'seedream-model',
      base_url: 'https://provider.example/v1',
      auth_profile: 'bearer',
      response_format: 'b64_json',
      max_images_per_call: 1,
    },
    image_generation: { min_pixels: 3_686_400, allowed_sizes: ['2K', '2048x2048'] },
  };
}

describe('GenerateImageTool 宽高比与参考图', () => {
  const roots: string[] = [];
  let conversationRoot: string;
  let referenceBytes: Buffer;

  beforeEach(async () => {
    conversationRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'linnya-generate-image-ref-'));
    roots.push(conversationRoot);
    referenceBytes = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 40, b: 40 } },
    }).png().toBuffer();
    await fsp.mkdir(path.join(conversationRoot, 'generated-images'), { recursive: true });
    await fsp.writeFile(path.join(conversationRoot, 'generated-images', 'ref.png'), referenceBytes);
    generateImages.mockReset();
    generateImages.mockResolvedValue([{
      filePath: path.join(conversationRoot, 'generated-images', 'out.png'),
      fileName: 'out.png',
      mediaType: 'image/png',
      byteLength: 128,
      width: 16,
      height: 9,
      sha256: 'b'.repeat(64),
      originalPrompt: 'banner',
      createdAt: '2026-11-29T00:00:00.000Z',
      model: 'gemini-2.5-flash-image',
    }]);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(roots.splice(0).map(root => fsp.rm(root, { recursive: true, force: true })));
  });

  function useModel(model: ModelConfig): void {
    vi.spyOn(modelCatalog, 'getModel').mockImplementation(id => (id === model.id ? model : undefined));
  }

  function context(modelId: string): ToolContext {
    return {
      conversationId,
      databaseService: { getDb: () => database },
      parentToolCallId: ToolCallIdSchema.parse('call-generate-image-ref'),
      imageGenerationModelId: modelId,
      toolResultImagePolicy: { deliveryFor: () => 'metadata_only' },
      physicalFileReader: createNodePhysicalFileReader(),
      conversationWorkDirectoryAdmission: {
        async withAdmission(_request, admitted) {
          return admitted({
            identity: deriveConversationWorkDirectoryIdentity(conversationId),
            absolutePath: conversationRoot,
            status: 'existing',
          });
        },
      },
    };
  }

  it('只接宽高比的模型：schema 只给 aspect_ratio 与 images，执行时按 locator 读入参考图字节', async () => {
    useModel(geminiModel());
    const tool = new GenerateImageTool();

    const schema = tool.getParametersForContext({ imageGenerationModelId: 'google-gemini-image' });
    expect(Object.keys(schema.properties)).toEqual(['prompt', 'aspect_ratio', 'images', 'n']);
    expect(schema.properties.aspect_ratio).toMatchObject({ enum: ['1:1', '16:9', '9:16'], default: '1:1' });

    await tool.run(
      {
        prompt: 'banner in the reference palette',
        aspect_ratio: '16:9',
        images: ['conversation:/generated-images/ref.png'],
      },
      context('google-gemini-image')
    );

    expect(generateImages).toHaveBeenCalledTimes(1);
    const input = generateImages.mock.calls[0][0];
    expect(input.shape).toEqual({ kind: 'aspect_ratio', aspectRatio: '16:9' });
    expect(input.referenceImages?.map(bytes => Buffer.from(bytes))).toEqual([referenceBytes]);
  });

  it('省略形状参数时用 schema 宣称的默认值', async () => {
    useModel(geminiModel());
    await new GenerateImageTool().run({ prompt: 'square icon' }, context('google-gemini-image'));
    expect(generateImages.mock.calls[0][0].shape).toEqual({ kind: 'aspect_ratio', aspectRatio: '1:1' });
  });

  it('参考图读不到、给了模型不接的形状参数时，在调用 Provider 前失败', async () => {
    useModel(geminiModel());
    const tool = new GenerateImageTool();

    await expect(
      tool.run({ prompt: 'x', images: ['conversation:/generated-images/missing.png'] }, context('google-gemini-image'))
    ).rejects.toThrow('参考图读不到');
    await expect(
      tool.run({ prompt: 'x', size: '1024x1024' }, context('google-gemini-image'))
    ).rejects.toThrow('只接受 aspect_ratio');
    expect(generateImages).not.toHaveBeenCalled();
  });

  it('上游没声明参考图的兼容接口：schema 不给 images，传了也拒绝', async () => {
    useModel(compatibleModel());
    const tool = new GenerateImageTool();

    const schema = tool.getParametersForContext({ imageGenerationModelId: 'custom-seedream' });
    expect(Object.keys(schema.properties)).toEqual(['prompt', 'size', 'n']);
    // Doubao 一类不收小图的模型，默认值退到列表里的 2048x2048，执行时也用它。
    expect(schema.properties.size).toMatchObject({ default: '2048x2048' });

    await expect(
      tool.run({ prompt: 'x', images: ['conversation:/generated-images/ref.png'] }, context('custom-seedream'))
    ).rejects.toThrow('不支持参考图');
    expect(generateImages).not.toHaveBeenCalled();

    await tool.run({ prompt: 'x' }, context('custom-seedream'));
    expect(generateImages.mock.calls[0][0].shape).toEqual({ kind: 'size', size: '2048x2048' });
  });
});
