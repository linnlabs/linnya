/**
 * @file src/tools/image_generation/GenerateImageTool.ts
 *
 * @brief 文本生成图片工具
 *
 * @description
 * 根据文本描述生成图片，支持多种参数配置。
 * 生成的图片会自动保存到指定目录并返回相关信息。
 */

import {
  CONVERSATION_IMAGE_MAX_BYTES,
  IMAGE_GENERATION_MAX_REFERENCE_IMAGES,
  ImageGenerationArgsSchema,
  ImageGenerationResultSchema,
  type ImageGenerationMedia,
} from '@app/schemas';
import {
  BaseTool,
  type ToolParameterProperty,
  ToolParameterSchema,
  type ToolArgs,
  type ToolContext,
  type LinnyaToolSchemaContext,
  resolveToolResultImageDelivery,
} from '../types';
import { ASSET_IMAGE_MAX_PIXELS } from '../../domains/assets/definitions/imageAssetPolicy';
import type { SavedGeneratedImageInfo } from '../../domains/assets/features/generated-image-publication';
import { modelCatalog, type ModelConfig } from 'src/domains/model-catalog';
import type { ImageGenerationShape } from 'src/domains/image-generation';
import {
  createMeteredImageGenerationPort,
  describeImageGenerationModel,
  generateAndPublishImages,
} from 'src/app-hosts/linnya/application/image-generation';
import { readConversationImageBytes } from 'src/app-hosts/linnya/application/file-read';
import { ImageGenerationModelNotConfiguredError } from './definitions/imageGenerationToolFailure';
import {
  IMAGE_GENERATION_SUPPORTED_SIZES,
  defaultImageGenerationToolAspectRatio,
  defaultImageGenerationToolSize,
  listImageGenerationToolAspectRatios,
  listImageGenerationToolSizes,
  resolveImageGenerationToolShape,
} from './functions/resolveImageGenerationToolShape';
import path from 'node:path';

/** 用量表和日志里的用途，与插件生成的图片分开统计。 */
const CONVERSATION_IMAGE_GENERATION_PURPOSE = 'conversation_image_generation';

function buildImageMedia(savedImages: readonly SavedGeneratedImageInfo[]): ImageGenerationMedia[] {
  return savedImages.map(image => ({
    path: image.filePath,
    media_type: image.mediaType,
    width: image.width,
    height: image.height,
  }));
}

export function toConversationImageLocator(conversationRoot: string, filePath: string): string {
  const relativePath = path.relative(conversationRoot, filePath);
  if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error(`Generated image escaped the conversation workspace: ${filePath}`);
  }
  return `conversation:/${relativePath.split(path.sep).join('/')}`;
}

async function issueGeneratedImageClaims(
  context: ToolContext,
  savedImages: readonly SavedGeneratedImageInfo[]
): Promise<
  { readonly attachments: readonly { readonly id: string; readonly uri: string }[] } | undefined
> {
  if (savedImages.length === 0) return undefined;
  const conversationId = context.conversationId?.trim();
  const toolCallId = context.parentToolCallId;
  const ingress = context.managedImageIngress;
  const claims = context.toolResultAssetClaims;
  if (!conversationId || !toolCallId || !ingress || !claims) {
    throw new Error('generate_image requires the host-managed conversation image claim ports.');
  }

  const registered = await Promise.all(
    savedImages.map(image =>
      ingress.ingestLocalImage({
        sourcePath: image.filePath,
        createdAt: image.createdAt,
      })
    )
  );
  const issued = claims.issueClaims({
    conversationId,
    toolCallId,
    selections: registered.map(asset => ({
      selectionId: `generate-image:${asset.assetId}`,
      assetId: asset.assetId,
    })),
  });
  return {
    attachments: issued.map(item => ({ id: item.selectionId, uri: item.uri })),
  };
}

/**
 * 参考图在会话目录 admission 内读取：与生成写入同一把目录锁，读到的就是本次运行能看到的文件。
 * 读不到直接报错，不跳过——少一张参考图生成的结果会和 Agent 以为的不一样。
 */
async function readReferenceImages(
  context: ToolContext,
  rootPath: string,
  locators: readonly string[],
): Promise<readonly Uint8Array[]> {
  if (locators.length === 0) return [];
  const reader = context.physicalFileReader;
  if (!reader) {
    throw new Error('generate_image requires the host physical file reader for reference images.');
  }
  const images: Uint8Array[] = [];
  for (const locator of locators) {
    const bytes = await readConversationImageBytes(reader, rootPath, locator, context.abortSignal);
    if (!bytes) {
      throw new Error(
        `参考图读不到：${locator}。只能用当前对话工作目录里的图片，例如之前生成结果的 image_locator。`
      );
    }
    images.push(bytes);
  }
  return images;
}

async function generateImagesInConversationWorkspace(
  context: ToolContext,
  modelId: string,
  prompt: string,
  options: {
    readonly shape: ImageGenerationShape;
    readonly n: number;
    readonly referenceLocators: readonly string[];
  }
): Promise<{ readonly rootPath: string; readonly images: readonly SavedGeneratedImageInfo[] }> {
  const conversationId = context.conversationId?.trim();
  const admission = context.conversationWorkDirectoryAdmission;
  if (!conversationId || !admission) {
    throw new Error('generate_image requires a host-managed conversation work directory.');
  }
  if (!context.databaseService) {
    throw new Error('generate_image requires the host workspace database to record usage.');
  }
  const imageGeneration = createMeteredImageGenerationPort(context.databaseService.getDb());
  return admission.withAdmission({ conversationId }, async directory => ({
    rootPath: directory.absolutePath,
    images: await generateAndPublishImages({
      purpose: CONVERSATION_IMAGE_GENERATION_PURPOSE,
      modelId,
      prompt,
      shape: options.shape,
      count: options.n,
      referenceImages: await readReferenceImages(
        context,
        directory.absolutePath,
        options.referenceLocators
      ),
      outputDir: path.join(directory.absolutePath, 'generated-images'),
      policy: {
        maxImageBytes: CONVERSATION_IMAGE_MAX_BYTES,
        maxImagePixels: ASSET_IMAGE_MAX_PIXELS,
      },
      ...(context.abortSignal ? { signal: context.abortSignal } : {}),
    }, { imageGeneration }),
  }));
}

function buildSizeParameter(modelId: string | undefined, model: ModelConfig | undefined): ToolParameterProperty {
  const constraints = model?.image_generation;
  const sizes = listImageGenerationToolSizes(constraints);
  const defaultSize = defaultImageGenerationToolSize(sizes);
  const minPixels = constraints?.min_pixels;
  const maxPixels = constraints?.max_pixels;
  const lines: string[] = [
    modelId
      ? `Image size. Options are model-specific (current model: ${modelId}).`
      : 'Image size. A configured image generation model is required at execution time.',
    `Common preset options: ${sizes.join(', ')}.`,
    `Default: ${defaultSize}.`,
  ];
  if (typeof minPixels === 'number' || typeof maxPixels === 'number') {
    const parts = [
      ...(typeof minPixels === 'number' ? [`min_pixels=${minPixels}`] : []),
      ...(typeof maxPixels === 'number' ? [`max_pixels=${maxPixels}`] : []),
    ];
    lines.push(`Model constraints: ${parts.join(', ')}.`);
  }
  lines.push('The selected size must satisfy the current model constraints.');
  return { type: 'string', description: lines.join('\n'), enum: [...sizes], default: defaultSize };
}

function buildAspectRatioParameter(model: ModelConfig | undefined): ToolParameterProperty {
  const ratios = listImageGenerationToolAspectRatios(model?.image_generation);
  const defaultRatio = defaultImageGenerationToolAspectRatio(ratios);
  return {
    type: 'string',
    description: `Aspect ratio of the image (width:height). The model picks the pixel size. Default: ${defaultRatio}.`,
    enum: [...ratios],
    default: defaultRatio,
  };
}

const REFERENCE_IMAGES_PARAMETER: ToolParameterProperty = {
  type: 'array',
  description:
    `Optional reference images, up to ${IMAGE_GENERATION_MAX_REFERENCE_IMAGES}: image_locator values from earlier results or other images in the conversation work directory. ` +
    'Use them to keep a subject, character, product, style or layout consistent, or to edit an image; say in the prompt what to take from each one.',
  items: { type: 'string', description: 'Conversation image locator, e.g. conversation:/generated-images/xxx.png.' },
  minItems: 1,
  maxItems: IMAGE_GENERATION_MAX_REFERENCE_IMAGES,
};

/**
 * 文本生成图片工具
 * 根据文本描述生成图片
 */
export class GenerateImageTool extends BaseTool {
  readonly name = 'generate_image';
  readonly streaming = {
    emitPlaceholder: true,
    emitArgumentSnapshots: true,
  } as const;

  get description() {
    return `Generate images from text descriptions. This tool can create visual content based on detailed text prompts.

# When to Use
- When the user requests image generation or visual content creation.
- When you need to create illustrations for explanations or examples.
- When the user asks to visualize concepts, objects, scenes, or ideas.

# Note
- The prompt should contain " No text" if you don't want to generate text in the image.

# Transparent assets
Image models cannot output real transparency; asked for it they paint a fake checkerboard. For an icon, sticker, decoration or isolated subject, ask for a flat solid #FF00FF background with no shadow on it (#00FF00 if the subject is pink, purple or magenta; several items may share one image with clear gaps). Then run \`linnya image slice <image_locator>\` in shell with requires_write_access: it writes one transparent PNG per item plus a check image to review.

# Output
Returns images on the screen.`;
  }

  /**
   * 根据本次 Host 调用中的图片生成模型绑定动态生成参数 schema
   *
   * 中文备注：
   * - 尺寸枚举来自模型配置的 `image_generation.allowed_sizes`，无需在工具里为每个模型硬编码；
   * - 只接宽高比的模型（Gemini、xAI）只给 aspect_ratio，不给 size：同时给两个时 Provider 会静默丢掉一个；
   * - 参考图只在上游 package 确认模型支持时出现，不让 Agent 传了却被忽略。
   */
  getParametersForContext(context: LinnyaToolSchemaContext): ToolParameterSchema {
    const modelId = context.imageGenerationModelId;
    const model = modelId ? modelCatalog.getModel(modelId) : undefined;
    const abilities = describeImageGenerationModel(model);

    return {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'Detailed description of the image to generate. Be specific and descriptive for better results.',
        },
        ...(abilities.shape === 'aspect_ratio'
          ? { aspect_ratio: buildAspectRatioParameter(model) }
          : { size: buildSizeParameter(modelId, model) }),
        ...(abilities.referenceImages ? { images: REFERENCE_IMAGES_PARAMETER } : {}),
        n: {
          type: 'integer',
          description: 'Number of images to generate (1-4). Default: 1.',
          default: 1,
        },
      },
      required: ['prompt'],
      additionalProperties: false,
    };
  }

  readonly parameters: ToolParameterSchema = {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description:
          'Detailed description of the image to generate. Be specific and descriptive for better results.',
      },
      size: {
        type: 'string',
        description: `Image size. Common options: ${IMAGE_GENERATION_SUPPORTED_SIZES.join(', ')}. Default: 1024x1024.

Note: The selected size must satisfy the current model constraints.`,
        enum: [...IMAGE_GENERATION_SUPPORTED_SIZES],
        default: '1024x1024',
      },
      n: {
        type: 'integer',
        description: 'Number of images to generate (1-4). Default: 1.',
        default: 1,
      },
    },
    required: ['prompt'],
    additionalProperties: false,
  };

  /**
   * 为工具的执行结果生成一个简洁的摘要。
   *
   * @功能 (What): 这个方法为图片生成工具的执行结果创建一个简短的文本摘要。
   * 这个摘要用于历史记录压缩，以节省 token，同时保留关键信息。
   *
   * @输入 (Input / @param):
   *   - `output`: `run` 返回的严格 `ImageGenerationResult` JSON 字符串。
   *
   * @输出 (Output / @returns):
   *   - 返回一个人类可读的字符串，总结了图片生成操作的结果。
   *     - 返回“成功生成了 N 张图片。”；影子裸路径输出不属于工具合同，不做兼容。
   *
   * @副作用 (Side-effects): 无。
   */
  getExecutionSummary(output: string): string {
    const parsed = ImageGenerationResultSchema.parse(JSON.parse(output));
    const count = typeof parsed.data === 'string' ? 1 : parsed.data.length;
    return `成功生成了 ${count} 张图片。`;
  }

  /**
   * 执行图片生成
   * @param rawArgs 工具参数
   * @param context 执行上下文
   * @returns 结构化的执行结果
   */
  async run(rawArgs: ToolArgs, context: ToolContext): Promise<string> {
    const args = ImageGenerationArgsSchema.parse(rawArgs);
    const { prompt, n } = args;

    const imageGenerationModelId = context.imageGenerationModelId?.trim();
    if (!imageGenerationModelId) {
      throw new ImageGenerationModelNotConfiguredError();
    }

    // 与 getParametersForContext 读同一份已加载目录：Agent 看到哪些参数，执行时就按哪些参数解释。
    // 目录初始化和模型存在性由生图端口负责，这里不重复。
    const model = modelCatalog.getModel(imageGenerationModelId);
    const abilities = describeImageGenerationModel(model);
    const referenceLocators = args.images ?? [];
    if (referenceLocators.length > 0 && !abilities.referenceImages) {
      throw new Error('当前图片生成模型不支持参考图，请去掉 images，只用 prompt 描述。');
    }

    const generated = await generateImagesInConversationWorkspace(
      context,
      imageGenerationModelId,
      prompt,
      {
        shape: resolveImageGenerationToolShape(args, model?.image_generation, abilities),
        n,
        referenceLocators,
      }
    );
    const savedImages = generated.images;
    const locators = savedImages.map(image =>
      toConversationImageLocator(generated.rootPath, image.filePath)
    );
    const media = buildImageMedia(savedImages);
    // 生成是主结果，回图只是增强反馈。Host 判断结果接收方能看图时才登记受管副本。
    const modelInput =
      resolveToolResultImageDelivery(context) === 'attach'
        ? await issueGeneratedImageClaims(context, savedImages)
        : undefined;

    // Agent 只接收会话工作区相对路径；renderer 展示所需的物理路径只存在于 presentation metadata。
    if (savedImages.length === 1) {
      const locator = locators[0];
      return JSON.stringify(
        ImageGenerationResultSchema.parse({
          data: locator,
          ...(media.length > 0 ? { media } : {}),
          ...(modelInput ? { modelInput } : {}),
          observation:
            `**Successfully generated!** The image for prompt "${prompt}" is rendered to the user.\n` +
            `image_locator: ${locator}\n` +
            `后续工具可用 read_file(locator=image_locator) 或 Shell/CLI 继续处理。\n` +
            `注意：路径是给后续工具用的，不要在给用户的回复正文里直接念出来。`,
        })
      );
    }

    const imageLocators = locators;
    const locatorListText = imageLocators
      .map((locator, index) => `  [${index}] ${locator}`)
      .join('\n');
    return JSON.stringify(
      ImageGenerationResultSchema.parse({
        data: imageLocators,
        ...(media.length > 0 ? { media } : {}),
        ...(modelInput ? { modelInput } : {}),
        observation:
          `**Successfully generated!** ${savedImages.length} images for prompt "${prompt}" are rendered to the user.\n` +
          `image_locators:\n${locatorListText}\n` +
          `后续工具可分别用 read_file(locator=image_locator) 或 Shell/CLI 继续处理。\n` +
          `注意：路径是给后续工具用的，不要在给用户的回复正文里直接念出来。`,
      })
    );
  }
}
