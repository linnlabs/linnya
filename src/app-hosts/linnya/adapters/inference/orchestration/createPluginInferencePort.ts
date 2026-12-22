import type Database from 'better-sqlite3';
import type { PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { createEmbeddingPort } from './createEmbeddingPort';
import { createRerankingPort } from './createRerankingPort';
import { createMeteredTextGenerationPort } from '../features/text-generation-metering';
import { createDocumentOcrPort } from '../../document-ocr';

/** SDK 和已授权 CLI 共用正式 Host 推理装配，不返回模型目录或凭据。文字请求的用量写入传入的工作区数据库。 */
export function createPluginInferencePort(db: Database.Database): PluginInferencePort {
  return {
    embedding: createEmbeddingPort(),
    reranking: createRerankingPort(),
    textGeneration: createMeteredTextGenerationPort(db),
    documentOcr: createDocumentOcrPort(),
  };
}
