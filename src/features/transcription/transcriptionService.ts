/**
 * @file src/transcription/transcriptionService.ts
 *
 * @brief [应用服务] 封装所有与音频转录相关的业务逻辑。
 *
 * @description
 * 该服务是 `features/transcription` 功能模块的核心实现。它主要负责：
 * 1. 接收来自上层的音频文件或路径。
 * 2. 检查文件格式和准备请求。
 * 3. 调用 Transcription feature 自有编排执行转录任务。
 * 4. 处理结果并返回。
 *
 * @dependency
 * - `TranscriptionPort`: 由宿主装配的转写端口，请求在端口内记用量。
 * - `@shared`: 使用通用日志和类型。
 *
 * @relationship
 * - **内聚**: 高度内聚。所有逻辑都围绕"处理音频转录"这一职责。
 * - **耦合**:
 *   - **调用**: TranscriptionPort
 *   - **被调用**: 上层应用如Electron主进程
 */

import { logger } from '@shared/index';

import { TranscriptionOptions } from './schemas';
import {
  formatTranscriptionResult,
  FormattedTranscriptionResult,
} from './utils/formatters';
import type { TranscriptionPort } from './definitions/transcriptionPort';

/** 用量表和日志里的用途。 */
const AUDIO_TRANSCRIPTION_PURPOSE = 'audio_transcription';

/**
 * 音频转录服务
 */
export class TranscriptionService {
  private readonly transcriptionPort: TranscriptionPort;

  /**
   * 构造函数
   * @param transcriptionPort Transcription feature 的窄能力合同
   */
  constructor(transcriptionPort: TranscriptionPort) {
    this.transcriptionPort = transcriptionPort;
    logger.info('TranscriptionService 初始化完成');
  }

  /**
   * 执行音频转录
   * @param audio 音频数据
   * @param filename 文件名
   * @param options 转录选项
   * @param modelId 模型ID（可选）
   * @returns 转录结果（包含格式化的 segments）
   */
  async transcribe(
    audio: Uint8Array,
    filename: string,
    options: TranscriptionOptions = {},
    modelId?: string
  ): Promise<FormattedTranscriptionResult> {
    logger.info('开始音频转录', {
      modelId: modelId ?? '按策略选择',
      bytes: audio.length,
    });

    // 准备转录参数
    // 优先使用 verbose_json 格式以获取时间戳信息
    const transcriptionParams = {
      language: options.language || 'zh',
      prompt: options.prompt || '这是一段中文音频。',
      responseFormat: options.responseFormat || 'verbose_json' // 改为 verbose_json
    };

    const transcriptionResult = await this.transcriptionPort.transcribe({
      purpose: AUDIO_TRANSCRIPTION_PURPOSE,
      modelId,
      audio,
      filename,
      params: transcriptionParams,
    });

    logger.info(`转录成功，文本长度: ${transcriptionResult.text.length}`);

    // 使用格式转换器统一输出格式
    const formattedResult = formatTranscriptionResult(transcriptionResult, {
      createSingleSegmentIfEmpty: true,
      modelName: transcriptionResult.modelId,
    });

    logger.info(`格式化完成，生成了 ${formattedResult.segments.length} 个段落`);
    return formattedResult;
  }
}
