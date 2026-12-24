/**
 * Transcription feature 对上层公开的稳定合同。
 *
 * 这里不暴露 SDK、供应商响应或模型注册表类型；调用方只需要知道
 * “提交音频并得到已归一化结果”这一项能力。
 */

export interface TranscriptionSegmentResult {
  start: number;
  end: number;
  text: string;
}

/** 归一化后的转写结果。语言、时长和句子级时间只在服务返回时才有。 */
export interface TranscriptionOutput {
  text: string;
  language?: string;
  duration?: number;
  segments?: TranscriptionSegmentResult[];
}

/** Feature port 返回值额外携带最终实际使用的模型。 */
export interface TranscriptionResult extends TranscriptionOutput {
  modelId: string;
}

export interface TranscriptionCall {
  /** 谁为了什么转写，格式与文字请求的用途相同。只用来记用量和写日志。 */
  readonly purpose: string;
  /** 留空时按转写模型策略选择。 */
  readonly modelId?: string;
  readonly audio: Uint8Array;
  /** 中止时取消实际请求。目前只有设置里的“测试调用”可以取消。 */
  readonly signal?: AbortSignal;
}

export interface TranscriptionPort {
  transcribe(call: TranscriptionCall): Promise<TranscriptionResult>;
}
