/**
 * @file src/audio-preprocessing/index.ts
 * 
 * @brief 音频预处理模块统一导出
 * 
 * @description
 * 提供流式音频预处理管道：由音频处理 Worker 完成解码、重采样和切分。
 */

import { mkdir } from 'node:fs/promises';
import { Logger } from '@shared/logger';
import { queueManager } from 'src/infra/task-queue/queues';
import {
  AudioPreprocessingConfig,
  DeepPartial,
  mergeConfig,
} from './config';
import {
  PreprocessingPipelineOptions,
  PreprocessingResult,
} from './types';

const logger = new Logger('audioPreprocessing');

interface StreamedAudioSegment {
  index: number;
  filePath: string;
  startTime: number;
  endTime: number;
  duration: number;
}

// 导出所有类型和配置
export * from './types';
export * from './config';

/**
 * 音频预处理管道
 * 
 * @description
 * 完整的音频预处理流程
 */
export class AudioPreprocessingPipeline {
  private config: AudioPreprocessingConfig;

  /**
   * 构造函数
   * 
   * @param userConfig 用户自定义配置（支持深度部分配置）
   */
  constructor(userConfig?: DeepPartial<AudioPreprocessingConfig>) {
    this.config = mergeConfig(userConfig);

    logger.info('音频预处理管道已初始化');
  }

  /**
   * 执行完整的预处理流程（流式处理）
   * 
   * @param options 管道选项
   * @returns 预处理结果
   */
  async process(options: PreprocessingPipelineOptions): Promise<PreprocessingResult> {
    const { inputPath, outputDir, onProgress } = options;
    await mkdir(outputDir, { recursive: true });

    logger.info('开始预处理音频（流式）');

    return new Promise((resolve, reject) => {
      const segments: PreprocessingResult['segments'] = [];
      let totalDuration = 0;

      // 调用流式音频处理队列
      const emitter = queueManager.processAudio({ filePath: inputPath, outputDir, config: this.config });

      // 监听进度事件
      emitter.on('progress', (progressData: { percent: number; stage: string }) => {
        logger.info(`[流式处理] 音频解码进度: ${progressData.percent.toFixed(1)}%`);
        // 向上传递进度
        if (onProgress) {
          onProgress(progressData.percent, progressData.stage);
        }
      });

      // 监听片段事件
      emitter.on('segment', (segmentInfo: StreamedAudioSegment) => {
        logger.debug(`收到片段 ${segmentInfo.index}: ${segmentInfo.duration.toFixed(2)}s`);

        segments.push({
          index: segmentInfo.index,
          filePath: segmentInfo.filePath,
          startTime: segmentInfo.startTime,
          endTime: segmentInfo.endTime,
          duration: segmentInfo.duration,
        });
      });

      // 监听完成事件
      emitter.on('done', (doneData: { totalSegments: number; totalDuration: number }) => {
        totalDuration = doneData.totalDuration;

        // 计算统计信息
        const durations = segments.map(s => s.duration);
        const stats = {
          segmentCount: segments.length,
          avgSegmentDuration: durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : 0,
          maxSegmentDuration: durations.length > 0 ? Math.max(...durations) : 0,
          minSegmentDuration: durations.length > 0 ? Math.min(...durations) : 0,
        };

        const result: PreprocessingResult = {
          segments,
          totalDuration,
          usedVad: false, // 流式处理使用固定切分
          stats,
        };

        logger.info('预处理完成（流式）', {
          totalDuration: result.totalDuration.toFixed(2),
          segmentCount: result.stats.segmentCount,
          avgDuration: result.stats.avgSegmentDuration.toFixed(2),
          usedVad: result.usedVad,
        });

        resolve(result);
      });

      // 失败原因已由队列记过日志，这里只转交
      emitter.on('error', reject);
    });
  }

  /**
   * 获取当前配置
   */
  getConfig(): AudioPreprocessingConfig {
    return { ...this.config };
  }
}

/**
 * 创建预处理管道的便捷函数
 * 
 * @param config 可选配置（支持深度部分配置）
 * @returns 管道实例
 */
export function createPipeline(config?: DeepPartial<AudioPreprocessingConfig>): AudioPreprocessingPipeline {
  return new AudioPreprocessingPipeline(config);
}
