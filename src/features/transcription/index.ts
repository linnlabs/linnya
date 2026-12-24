/**
 * @file src/transcription/index.ts
 *
 * @brief [导出入口] 统一导出transcription模块的公共API。
 *
 * @description
 * 该文件只导出模块外真正使用的类型、函数和服务实例。
 */

export type { TranscriptionPort } from './definitions/transcriptionPort';
export { TranscriptionProviderError } from './definitions/transcriptionErrors';
export { TranscriptionEngine, type TranscriptionModelCatalog } from './orchestration/transcriptionEngine';
export { TranscriptionService } from './transcriptionService';
export { LongAudioTranscriptionService } from './longAudioTranscriptionService';
export { createTranscriptionRouter } from './routes/transcriptionRouter';
