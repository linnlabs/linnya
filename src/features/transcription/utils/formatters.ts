/**
 * @file src/transcription/formatters.ts
 * 
 * @brief 转录结果格式转换器
 * 
 * @description
 * 提供统一的格式转换功能，将各种 ASR 输出格式转换为前端期望的格式。
 * 职责：
 * - 格式化时间戳（秒 → "HH:MM:SS"）
 * - 统一字段名（start/end → startTime/endTime/timestamp）
 * - 处理无 segments 的短音频场景
 * 
 * 设计原则：
 * - 单一职责：只负责格式转换，不涉及业务逻辑
 * - 纯函数：输入相同则输出相同，无副作用
 * - 类型安全：使用明确的类型定义
 */

import { Logger } from '@shared/logger';

const logger = new Logger('transcriptionFormatters');

/**
 * 前端期望的段落格式
 */
export interface FormattedSegment {
  /** 段落文本 */
  text: string;
  
  /** 格式化的时间戳字符串（如 "00:01:23"） */
  timestamp: string;
  
  /** 开始时间（秒） */
  startTime: number;
  
  /** 结束时间（秒，可选） */
  endTime?: number;
  
  /** 翻译文本（可选） */
  translation?: string;
}

/**
 * 前端期望的转录结果格式
 */
export interface FormattedTranscriptionResult {
  /** 完整的转录文本 */
  text: string;
  
  /** 分段信息（带时间戳） */
  segments: FormattedSegment[];
  
  /** 元信息（可选） */
  metadata?: {
    language?: string;
    duration?: number;
    model?: string;
  };
}

/**
 * ASR 原始段落格式（Whisper verbose_json）
 */
export interface RawASRSegment {
  /** 段落文本 */
  text: string;
  
  /** 开始时间（秒） */
  start: number;
  
  /** 结束时间（秒） */
  end: number;
  
}

/**
 * 将秒数转换为 "HH:MM:SS" 格式
 * 
 * @param seconds 秒数（可以是小数）
 * @returns 格式化的时间戳字符串
 * 
 * @example
 * formatTimestamp(0) // "00:00:00"
 * formatTimestamp(65) // "00:01:05"
 * formatTimestamp(3661.5) // "01:01:01"
 */
export function formatTimestamp(seconds: number): string {
  const totalSeconds = Math.floor(seconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;

  return [
    hours.toString().padStart(2, '0'),
    minutes.toString().padStart(2, '0'),
    secs.toString().padStart(2, '0'),
  ].join(':');
}

/**
 * 将 ASR 原始段落格式转换为前端格式
 * 
 * @param segment ASR 原始段落
 * @param offsetSeconds 时间偏移（用于长音频合并场景）
 * @returns 格式化的段落
 */
export function formatSegment(
  segment: RawASRSegment,
  offsetSeconds: number = 0
): FormattedSegment {
  const startTime = segment.start + offsetSeconds;
  const endTime = segment.end + offsetSeconds;
  
  return {
    text: segment.text.trim(),
    timestamp: formatTimestamp(startTime),
    startTime,
    endTime,
  };
}

/**
 * 将 ASR 转录结果转换为前端期望格式
 * 
 * @param transcriptionResult ASR 原始结果
 * @param options 转换选项
 * @returns 格式化的转录结果
 * 
 * @example
 * // 有 segments 的情况（Whisper verbose_json）
 * const result = formatTranscriptionResult({
 *   text: "Hello world",
 *   segments: [
 *     { text: "Hello", start: 0, end: 0.5 },
 *     { text: "world", start: 0.5, end: 1.0 }
 *   ]
 * });
 * 
 * // 无 segments 的情况（降级处理）
 * const result = formatTranscriptionResult({
 *   text: "Hello world"
 * });
 * // 返回: { text: "Hello world", segments: [{ text: "Hello world", timestamp: "00:00:00", startTime: 0 }] }
 */
export function formatTranscriptionResult(
  transcriptionResult: {
    text: string;
    segments?: RawASRSegment[];
    language?: string;
    duration?: number;
  },
  options: {
    /** 时间偏移（用于长音频场景） */
    offsetSeconds?: number;
    /** 如果无 segments，是否创建单个段落 */
    createSingleSegmentIfEmpty?: boolean;
    /** 模型名称（用于元信息） */
    modelName?: string;
  } = {}
): FormattedTranscriptionResult {
  const {
    offsetSeconds = 0,
    createSingleSegmentIfEmpty = true,
    modelName,
  } = options;

  let formattedSegments: FormattedSegment[] = [];

  // 情况 1: ASR 返回了 segments（推荐）
  if (transcriptionResult.segments && transcriptionResult.segments.length > 0) {
    formattedSegments = transcriptionResult.segments.map(segment =>
      formatSegment(segment, offsetSeconds)
    );
    
    logger.debug(`格式化了 ${formattedSegments.length} 个段落`);
  } 
  // 情况 2: ASR 未返回 segments，创建单个段落（降级方案）
  else if (createSingleSegmentIfEmpty && transcriptionResult.text) {
    formattedSegments = [{
      text: transcriptionResult.text.trim(),
      timestamp: formatTimestamp(offsetSeconds),
      startTime: offsetSeconds,
      endTime: offsetSeconds + (transcriptionResult.duration || 0),
    }];
    
    logger.debug('ASR 未返回 segments，创建了单个段落');
  }
  // 情况 3: 完全没有内容
  else {
    logger.warn('转录结果为空或无 segments');
  }

  return {
    text: transcriptionResult.text || '',
    segments: formattedSegments,
    metadata: {
      language: transcriptionResult.language,
      duration: transcriptionResult.duration,
      model: modelName,
    },
  };
}
