import type Database from 'better-sqlite3';
import type { PluginInferencePort } from '@linnya/plugin-host-contract/backend/inferenceRuntime';
import { UNSPECIFIED_MODEL_CALL_PURPOSE } from '@app/schemas/plugins/inference-worker';
import { createMeteredEmbeddingPort } from './createEmbeddingPort';
import { createMeteredRerankingPort } from './createRerankingPort';
import { createMeteredTextGenerationPort } from '../features/text-generation-metering';
import { createMeteredDocumentOcrPort } from '../../document-ocr';

/**
 * 检索等操作在 Backend 里直接调用端口，不经过 Worker 请求校验。
 * 合同增加用途之前打包的插件不带用途，请求照常执行，与它们的 Worker 请求记在同一个名称下。
 */
function withPurpose<Request extends { readonly purpose: string }>(request: Request): Request {
  return { ...request, purpose: request.purpose ?? UNSPECIFIED_MODEL_CALL_PURPOSE };
}

/** SDK 和已授权 CLI 共用正式 Host 推理装配，不返回模型目录或凭据。用量写入传入的工作区数据库。 */
export function createPluginInferencePort(db: Database.Database): PluginInferencePort {
  const embedding = createMeteredEmbeddingPort(db);
  const reranking = createMeteredRerankingPort(db);
  const documentOcr = createMeteredDocumentOcrPort(db);
  return {
    embedding: { embed: request => embedding.embed(withPurpose(request)) },
    reranking: { rerank: request => reranking.rerank(withPurpose(request)) },
    textGeneration: createMeteredTextGenerationPort(db),
    documentOcr: { ...documentOcr, recognizeDocument: request => documentOcr.recognizeDocument(withPurpose(request)) },
  };
}
