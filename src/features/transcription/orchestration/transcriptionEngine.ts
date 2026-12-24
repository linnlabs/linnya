/**
 * @file src/features/transcription/orchestration/transcriptionEngine.ts
 *
 * @brief 音频转录引擎，专门处理音频转录相关任务
 *
 * @description
 * 该模块专门负责音频转录功能，包括：
 * 1. 调用各种转录API（如Whisper、speech-to-text等）
 * 2. 处理音频文件格式转换
 * 3. 管理转录参数和配置
 * 4. 提供统一的转录接口
 * 5. 通过 ASR 适配器支持不同供应商的 API
 *
 * 该编排属于 Transcription feature，不通过宽 AIEngine 转发。
 */

import { ModelCallPurposeSchema } from '@app/schemas/plugins/inference-worker';
import { modelCatalog as defaultCatalog } from 'src/domains/model-catalog';
import { Logger } from 'src/shared/logger';
import { describeUnexpectedError } from 'src/shared/logging';
import { createTranscriptionAdapter } from '../adapters';
import type { ModelConfig as RegistryModelConfig } from 'src/domains/model-catalog';
import type { ResolvedTranscriptionModel } from '../adapters/types';
import type {
  TranscriptionCall,
  TranscriptionCallMeter,
  TranscriptionPort,
  TranscriptionResult,
} from '../definitions/transcriptionPort';
import { TranscriptionModelUnavailableError } from '../definitions/transcriptionErrors';

const logger = new Logger('transcriptionEngine');

function resolveTranscriptionModel(
  model: RegistryModelConfig,
  credential: string | undefined
): ResolvedTranscriptionModel {
  /**
   * 根因修复：
   * - ASR 适配器工厂只需要一组稳定字段；
   * - Model Catalog 的 ModelConfig 包含更多 UI/启用状态字段；
   * - 之前曾用宽断言绕过类型系统，这里改为显式映射，保证字段语义一致。
   */
  if (!model.transcription_route) {
    throw new Error(`转录模型 '${model.id}' 缺少 transcription_route`);
  }
  if (!credential?.trim()) {
    throw new Error(`转录模型 '${model.id}' 缺少凭据`);
  }
  return {
    id: model.id,
    route: model.transcription_route,
    credential,
    display_name: model.display_name,
  };
}

/** 转写只需要的目录能力。测试尚未保存的模型时由 Host 传入临时目录。 */
export interface TranscriptionModelCatalog {
  initialize(): Promise<void>;
  getModel(id: string): RegistryModelConfig | undefined;
  resolveCredential(modelId: string): string | undefined;
}

/**
 * 音频转录引擎类
 */
export class TranscriptionEngine implements TranscriptionPort {
  private readonly meter: TranscriptionCallMeter;
  private readonly resolveDefaultModelId: () => string | undefined;
  private readonly catalog: TranscriptionModelCatalog;

  constructor({
    meter,
    resolveDefaultModelId,
    catalog = defaultCatalog,
  }: {
    meter: TranscriptionCallMeter;
    resolveDefaultModelId: () => string | undefined;
    catalog?: TranscriptionModelCatalog;
  }) {
    this.meter = meter;
    this.resolveDefaultModelId = resolveDefaultModelId;
    this.catalog = catalog;
    logger.info('TranscriptionEngine initialized');
  }

  /**
   * 获取默认转录模型ID
   */
  private getDefaultTranscriptionModelId(): string {
    const resolved = this.resolveDefaultModelId();

    if (!resolved) {
      throw new TranscriptionModelUnavailableError();
    }

    logger.info(`使用默认转录模型: ${resolved}`);
    return resolved;
  }

  /**
   * 转录音频文件
   */
  async transcribe(call: TranscriptionCall): Promise<TranscriptionResult> {
    const { modelId, audio, filename, params = {}, signal } = call;
    let selectedModelId = modelId;
    try {
      const purpose = ModelCallPurposeSchema.parse(call.purpose);

      // 确保模型注册表已初始化
      await this.catalog.initialize();

      // 确定要使用的模型ID
      const finalModelId = modelId || this.getDefaultTranscriptionModelId();
      selectedModelId = finalModelId;
      
      // 获取模型配置
      const modelConfig = this.catalog.getModel(finalModelId);
      if (!modelConfig) {
        throw new Error(`转录模型 '${finalModelId}' 未找到`);
      }

      // 检查模型是否支持音频转录
      if (!modelConfig.capabilities.includes('audio_transcription')) {
        throw new Error(`模型 '${finalModelId}' 不支持音频转录功能`);
      }

      logger.info('开始转录音频', { modelId: finalModelId, bytes: audio.length });

      // 已经取消的请求不发出，也不记用量。
      signal?.throwIfAborted();

      // 使用 ASR 适配器系统
      // 根据模型配置自动选择合适的适配器（Whisper、Qwen ASR 等）
      const adapter = createTranscriptionAdapter(
        resolveTranscriptionModel(modelConfig, this.catalog.resolveCredential(finalModelId))
      );
      
      // 调用适配器进行转录
      const result = await this.meter(
        { purpose, modelId: finalModelId, signal },
        () => adapter.transcribe(audio, filename, params, signal)
      );
      
      logger.info(`转录完成: ${result.text.length} 字符, 语言: ${result.language || 'unknown'}`);
      
      return {
        ...result,
        modelId: finalModelId,
      };

    } catch (error) {
      if (!signal?.aborted) logger.error('转录失败', {
        modelId: selectedModelId,
        error: describeUnexpectedError(error),
      });
      throw error;
    }
  }

  // Note: getMimeTypeFromFilename 和 parseTranscriptionResponse 方法
  // 已移至各个 ASR 适配器中，以支持不同供应商的特定格式

  /**
   * 获取支持的音频格式列表
   */
  getSupportedFormats(): string[] {
    return ['mp3', 'mp4', 'm4a', 'wav', 'webm', 'ogg', 'flac', 'aac'];
  }

  /**
   * 验证音频文件格式
   */
  validateAudioFormat(filename: string): boolean {
    const ext = filename.toLowerCase().split('.').pop();
    return this.getSupportedFormats().includes(ext || '');
  }
}
