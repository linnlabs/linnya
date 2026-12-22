/**
 * @file src/audio-preprocessing/types.ts
 * 
 * @brief 音频预处理相关的类型定义
 */

/**
 * 预处理管道选项
 */
export interface PreprocessingPipelineOptions {
  /**
   * 输入音频路径
   */
  inputPath: string;

  /**
   * 输出目录
   */
  outputDir: string;

  /**
   * 进度回调函数（流式处理）
   */
  onProgress?: (percent: number, stage: string) => void;
}

/**
 * 预处理结果
 */
export interface PreprocessingResult {
  /**
   * 切分后的片段信息
   */
  segments: Array<{
    /**
     * 片段索引
     */
    index: number;

    /**
     * 输出文件路径
     */
    filePath: string;

    /**
     * 起始时间（秒）
     */
    startTime: number;

    /**
     * 结束时间（秒）
     */
    endTime: number;

    /**
     * 持续时长（秒）
     */
    duration: number;
  }>;

  /**
   * 原始音频总时长
   */
  totalDuration: number;

  /**
   * 是否使用了 VAD
   */
  usedVad: boolean;

  /**
   * 处理统计信息
   */
  stats: {
    /**
     * 片段总数
     */
    segmentCount: number;

    /**
     * 平均片段时长（秒）
     */
    avgSegmentDuration: number;

    /**
     * 最长片段时长（秒）
     */
    maxSegmentDuration: number;

    /**
     * 最短片段时长（秒）
     */
    minSegmentDuration: number;
  };
}
