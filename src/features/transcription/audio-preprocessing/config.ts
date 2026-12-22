/**
 * @file src/audio-preprocessing/config.ts
 * 
 * @brief 音频预处理配置参数
 * 
 * @description
 * 集中管理所有音频预处理相关的配置参数，包括：
 * - 音频加载参数
 * - 切分策略参数
 */

/**
 * 深度 Partial 类型工具
 */
export type DeepPartial<T> = T extends object ? {
  [P in keyof T]?: DeepPartial<T[P]>;
} : T;

/**
 * 音频预处理配置接口
 */
export interface AudioPreprocessingConfig {
  /**
   * 目标采样率（Hz）
   * @default 16000
   * @description 大多数语音识别模型使用 16kHz，高质量场景可使用 48000
   */
  sampleRate: number;

  /**
   * 目标声道数
   * @default 1
   * @description 1=单声道（推荐），2=立体声
   */
  channels: number;

  /**
   * 音频切分配置
   */
  segmentation: {
    /**
     * 目标切分时长（秒）
     * @default 120
     * @description 尝试在接近此时长处切分音频，会寻找最近的静音点
     */
    segmentThresholdS: number;

    /**
     * 最大切分时长（秒）
     * @default 180
     * @description 硬性上限，超过此时长会强制切分，无论是否在静音处
     */
    maxSegmentThresholdS: number;

    /**
     * 重叠时长（秒）
     * @default 5
     * @description 相邻片段之间的重叠时长，用于保证转录上下文完整性
     * 设置为 0 则不重叠（传统切分）
     */
    overlapS: number;
  };
}

/**
 * 默认配置
 */
export const DEFAULT_CONFIG: AudioPreprocessingConfig = {
  sampleRate: 16000,
  channels: 1,
  segmentation: {
    // createSegments 会确保应用重叠后不超过此限制
    segmentThresholdS: 90,    // 目标 1.5 分钟（保持合理的片段大小）
    maxSegmentThresholdS: 120, // 最大 2 分钟（Qwen ASR 硬性限制）
    overlapS: 5,               // 5 秒重叠
  },
};

/**
 * 环境变量配置覆盖
 * 
 * @description
 * 从环境变量读取配置，优先级高于默认配置
 */
export function getConfigFromEnv(): Partial<AudioPreprocessingConfig> {
  const config: Partial<AudioPreprocessingConfig> = {};

  if (process.env.AUDIO_SAMPLE_RATE) {
    config.sampleRate = parseInt(process.env.AUDIO_SAMPLE_RATE, 10);
  }

  if (process.env.SEGMENT_THRESHOLD_S) {
    config.segmentation = {
      ...DEFAULT_CONFIG.segmentation,
      segmentThresholdS: parseInt(process.env.SEGMENT_THRESHOLD_S, 10),
    };
  }

  if (process.env.MAX_SEGMENT_THRESHOLD_S) {
    config.segmentation = {
      ...DEFAULT_CONFIG.segmentation,
      maxSegmentThresholdS: parseInt(process.env.MAX_SEGMENT_THRESHOLD_S, 10),
    };
  }

  return config;
}

/**
 * 合并配置
 * 
 * @param userConfig 用户自定义配置（支持深度部分配置）
 * @returns 合并后的完整配置
 */
export function mergeConfig(
  userConfig?: DeepPartial<AudioPreprocessingConfig>
): AudioPreprocessingConfig {
  const envConfig = getConfigFromEnv();
  
  return {
    ...DEFAULT_CONFIG,
    ...envConfig,
    ...userConfig,
    segmentation: {
      ...DEFAULT_CONFIG.segmentation,
      ...envConfig.segmentation,
      ...userConfig?.segmentation,
    },
  };
}

