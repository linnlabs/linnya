/**
 * @file src/parsers/imageParser.ts
 *
 * **功能 (What):** 图像解析器，负责将常见图片格式解析为统一的结构化数据格式
 * **输入 (Input / @param):** 
 * @param data - 图像文件的二进制内容 (Uint8Array)
 * @param docId - 文档的唯一ID (string)
 * @param updater - 可选的进度更新器函数
 * **输出 (Output / @returns):** 
 * 返回一个 Promise，解析为包含图像描述的 ParsedBlock 数组
 * **副作用 (Side-effects):** 
 * 1. 将图像二进制交给非 Agent 文本生成端口进行视觉识别
 * 3. 通过 updater 函数更新解析进度
 * 4. 生成结构化的图像描述数据
 *
 * @description
 * 该文件实现了对图像文件的AI驱动解析功能。由于图像解析需要文本生成端口和视觉模型，
 * 普通的 parse 方法作为占位符，真正的解析通过 parseImageWithAi 方法实现。
 *
 * @see
 * - `src/parsers/pdfParser/strategies/VisionRecognitionStrategy.ts` (类似AI视觉处理)
 */

import { setTimeout as wait } from 'node:timers/promises';
import { Parser, ParsedBlock, ProgressUpdater, generateBlockId } from './types';
import type { TextGenerationPort } from 'src/domains/model-inference';
import { TextGenerationFailure } from 'src/domains/model-inference/failures';
import type { TextGenerationImageMediaType } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { prepareImageParsingInput } from './functions/prepareImageParsingInput';
import { IMAGE_DESCRIPTION_PROMPT_CONTENT, IMAGE_DESCRIPTION_PURPOSE } from './definitions/imageDescriptionPrompt';
import { classifyOcrError } from './functions/errorClassification';
import { EmptyOcrContentError } from './pdfParser/definitions/ocrErrors';
import { Logger } from '../../shared/logging/orchestration/diagnosticLogger';

const logger = new Logger('ImageParser');

/**
 * **功能 (What):** 图像文件解析器类
 * **输入 (Input):** 实现 Parser 接口
 * **输出 (Output):** 提供图像解析方法
 * **副作用 (Side-effects):** 无副作用，纯解析器类
 */
export class ImageParser implements Parser {
  async parse(_data: Uint8Array, _docId: string, _updater?: ProgressUpdater): Promise<ParsedBlock[]> {
    throw new Error('图片解析需要调用方显式传入视觉模型，请使用 parseImageWithAi');
  }

  /**
   * **功能 (What):** 使用AI视觉模型解析图像内容
   * **输入 (Input / @param):** 
   * @param data - 图像文件的二进制内容
   * @param docId - 文档ID
   * @param textGeneration - 非 Agent 文本生成端口
   * @param visionModelId - 视觉模型ID
   * @param updater - 进度更新器（可选）
   * **输出 (Output / @returns):** 包含图像描述的ParsedBlock数组
   * **副作用 (Side-effects):** 
   * 1. 调用文本生成端口进行视觉识别
   * 3. 更新解析进度状态
   */
  async parseImageWithAi(
    data: Uint8Array,
    docId: string,
    textGeneration: TextGenerationPort,
    visionModelId: string,
    updater?: ProgressUpdater,
    signal?: AbortSignal
  ): Promise<ParsedBlock[]> {
    signal?.throwIfAborted();

    try {
      const imageInput = await prepareImageParsingInput(data);
      signal?.throwIfAborted();
      // 更新进度 - 开始解析
      if (updater) {
        updater(5, '开始AI图像识别...');
      }

      if (updater) {
        updater(20, '正在调用AI视觉模型...');
      }

      if (updater) {
        updater(40, 'AI模型分析中...');
      }

      const response = await this.recognizeImageContentWithRetry(
        imageInput.bytes,
        imageInput.mediaType,
        textGeneration,
        visionModelId,
        5, // maxRetries
        updater,
        signal
      );
      signal?.throwIfAborted();

      if (updater) {
        updater(80, '处理AI识别结果...');
      }

      const description = response.trim();

      if (updater) {
        updater(100, `图像解析完成`);
      }

      // 生成ParsedBlock结果
      if (description && description.length > 0) {
        const parsedBlock: ParsedBlock = {
          blockId: generateBlockId(docId, 0, description),
          text: description,
          type: 'image',
          metadata: {
            docId,
            contentType: 'image_description',
            page: 1, // 图片默认认为都在第一页
            aiModel: visionModelId,
            processedAt: new Date().toISOString()
          }
        };

        return [parsedBlock];
      } else {
        return [];
      }

    } catch (error) {
      signal?.throwIfAborted();
      const errorMessage = error instanceof Error ? error.message : '未知错误';
      if (updater) {
        updater(100, `解析失败: ${errorMessage}`);
      }
      throw error;
    }
  }

  /**
   * **功能 (What):** 带指数退避重试的AI图像识别
   * **输入 (Input / @param):** 
   * @param imageBytes - 图像二进制内容
   * @param textGeneration - 非 Agent 文本生成端口
   * @param visionModelId - 视觉模型ID
   * @param maxRetries - 最大重试次数
   * @param updater - 进度更新器（可选）
   * **输出 (Output / @returns):** AI识别结果
   * **副作用 (Side-effects):** 调用文本生成端口，等待重试间隔
   */
  private async recognizeImageContentWithRetry(
    imageBytes: Uint8Array,
    mediaType: TextGenerationImageMediaType,
    textGeneration: TextGenerationPort,
    visionModelId: string,
    maxRetries: number = 5,
    updater?: ProgressUpdater,
    signal?: AbortSignal
  ): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
      signal?.throwIfAborted();
      try {
        const response = await textGeneration.generate({
          purpose: IMAGE_DESCRIPTION_PURPOSE,
          modelId: visionModelId,
          messages: [
            { role: 'system', content: IMAGE_DESCRIPTION_PROMPT_CONTENT },
            {
              role: 'user',
              content: [{ type: 'image', mediaType, bytes: imageBytes }],
            },
          ],
          maxOutputTokens: 4_000,
          temperature: 0.1,
          ...(signal ? { signal } : {}),
        });
        signal?.throwIfAborted();
        const content = response.text.trim();
        if (content) return content;
        // 空内容多半是模型这一次没答好，与限流、超时走同一条重试路。
        throw new EmptyOcrContentError('视觉模型没有返回图片内容');
      } catch (error) {
        signal?.throwIfAborted();
        const { kind, retryable } = classifyOcrError(error);
        if (!retryable || attempt === maxRetries) {
          logger.error('图片视觉识别失败', {
            modelId: visionModelId,
            attempts: attempt,
            kind,
            code: error instanceof TextGenerationFailure ? error.code : undefined,
          });
          // 原样抛出：用户要看到的是真正的原因，重试了几次只写进日志。
          throw error;
        }
        const delayMs = Math.min(1000 * 2 ** (attempt - 1), 30_000);
        updater?.(40 + attempt * 8, `AI重试中，等待 ${delayMs / 1000}s...`);
        await wait(delayMs, undefined, { signal });
      }
    }
  }

  /**
   * **功能 (What):** 检查文件是否为支持的图像格式
   * **输入 (Input / @param):** 
   * @param filename - 文件名或扩展名
   * **输出 (Output / @returns):** 是否为支持的图像格式
   * **副作用 (Side-effects):** 无副作用，纯检查函数
   */
  static isSupportedImageFormat(filename: string): boolean {
    const supportedExtensions = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'];
    const extension = filename.toLowerCase().includes('.') 
      ? '.' + filename.split('.').pop() 
      : filename.toLowerCase();
    
    return supportedExtensions.includes(extension);
  }

  /**
   * **功能 (What):** 获取所有支持的图像文件扩展名
   * **输入 (Input):** 无
   * **输出 (Output / @returns):** 支持的扩展名数组
   * **副作用 (Side-effects):** 无副作用，纯静态方法
   */
  static getSupportedExtensions(): string[] {
    return ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif'];
  }
}

/**
 * **功能 (What):** 独立的图像解析函数，供外部直接调用
 * **输入 (Input / @param):** 
 * @param data - 图像文件的二进制内容
 * @param docId - 文档ID
 * @param textGeneration - 非 Agent 文本生成端口
 * @param visionModelId - 视觉模型ID
 * @param updater - 进度更新器（可选）
 * **输出 (Output / @returns):** 包含图像描述的ParsedBlock数组
 * **副作用 (Side-effects):** 调用ImageParser实例方法
 */
export async function parseImageWithAi(
  data: Uint8Array,
  docId: string,
  textGeneration: TextGenerationPort,
  visionModelId: string,
  updater?: ProgressUpdater,
  signal?: AbortSignal
): Promise<ParsedBlock[]> {
  const parser = new ImageParser();
  return parser.parseImageWithAi(data, docId, textGeneration, visionModelId, updater, signal);
} 
