import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ModelConfig } from 'src/domains/model-catalog';
import { modelCatalog as defaultCatalog } from 'src/domains/model-catalog';
import {
  EmbeddingFailure,
  type EmbeddingPort,
  validateEmbeddingResult,
} from 'src/domains/model-inference';
import {
  defaultProviderOutboundDiagnostics,
  type ProviderOutboundDiagnosticsPort,
} from 'src/domains/provider-diagnostics/features/provider-outbound';
import type { embedWithAiSdk } from '../capabilities/ai-sdk/orchestration/embedWithAiSdk';
import { classifyAiSdkFailure } from '@linnlabs/linnkit-provider-ai-sdk';
import { createOneShotUsageRecorder, runMeteredProviderCall, type OneShotUsageRecorder } from '../../token-accounting';
import { resolveEmbeddingSpaceId } from '../functions/resolveEmbeddingSpaceId';

export interface EmbeddingModelCatalog {
  initialize(): Promise<void>;
  getModel(id: string): ModelConfig | undefined;
  resolveCredential(modelId: string): string | undefined;
}

export interface CreateEmbeddingPortDependencies {
  readonly recordUsage: OneShotUsageRecorder;
  readonly catalog?: EmbeddingModelCatalog;
  readonly invoke?: typeof embedWithAiSdk;
  readonly outbound_diagnostics?: ProviderOutboundDiagnosticsPort;
}

export function createEmbeddingPort(
  dependencies: CreateEmbeddingPortDependencies
): EmbeddingPort {
  const catalog = dependencies.catalog ?? defaultCatalog;
  const invoke: typeof embedWithAiSdk = dependencies.invoke ?? (async (route, request) => {
    const { embedWithAiSdk } = await import('../capabilities/ai-sdk/orchestration/embedWithAiSdk');
    return embedWithAiSdk(route, request);
  });
  const host = {
    recordUsage: dependencies.recordUsage,
    diagnostics: dependencies.outbound_diagnostics ?? defaultProviderOutboundDiagnostics,
  };
  return {
    async embed(request) {
      await catalog.initialize();
      const model = catalog.getModel(request.modelId);
      if (!model) {
        throw new EmbeddingFailure(
          'protocol',
          'model_not_found',
          false,
          `Embedding 模型 '${request.modelId}' 不存在`
        );
      }
      if (!model.embedding_route) {
        throw new EmbeddingFailure(
          'protocol',
          'route_missing',
          false,
          `Embedding 模型 '${request.modelId}' 缺少 embedding_route`
        );
      }
      // route 与来源身份在 await Provider 前一起冻结，不能完成后重读已被设置页编辑的目录。
      const route = { ...model.embedding_route };
      const spaceId = resolveEmbeddingSpaceId(route);
      if (request.expectedSpaceId !== undefined && request.expectedSpaceId !== spaceId) {
        throw new EmbeddingFailure(
          'protocol',
          'embedding_space_mismatch',
          false,
          '嵌入模型的接口或上游模型已变化，请重建原索引后继续'
        );
      }
      const credential = catalog.resolveCredential(request.modelId);
      if (route.auth_profile === 'bearer' && !credential) {
        throw new EmbeddingFailure(
          'protocol',
          'credential_missing',
          false,
          `Embedding 模型 '${request.modelId}' 缺少凭据`
        );
      }
      return runMeteredProviderCall(host, {
        purpose: request.purpose,
        signal: request.signal,
        outbound: {
          attempt_id: randomUUID(),
          operation: 'embedding',
          route: {
            model_id: request.modelId,
            endpoint_id: route.endpoint_id,
            endpoint_model_id: route.endpoint_model_id,
            api_surface: route.api_surface,
            capability_id: route.capability_id,
          },
          input: { kind: 'embedding', value_count: request.values.length },
        },
        async request(reportUsage) {
          const result = await invoke(
            {
              providerId: route.endpoint_id,
              providerModelId: route.endpoint_model_id,
              baseUrl: route.base_url,
              ...(route.auth_profile === 'bearer' ? { apiKey: credential } : {}),
            },
            request
          );
          reportUsage(result.usage);
          validateEmbeddingResult(request.values, result.vectors);
          return { ...result, spaceId };
        },
        classifyError(cause) {
          if (cause instanceof EmbeddingFailure) return { failure: cause, error: cause };
          const failure = classifyAiSdkFailure(cause, request.signal);
          return {
            failure,
            error: new EmbeddingFailure(
              failure.kind,
              failure.code,
              failure.retryable,
              `Embedding Provider 调用失败：${failure.code}`
            ),
          };
        },
        reject: (code, message) => new EmbeddingFailure('protocol', code, false, message),
      });
    },
  };
}

/** 交给业务使用的向量端口，用量写入传入的工作区数据库。 */
export function createMeteredEmbeddingPort(
  db: Database.Database,
  dependencies: Omit<CreateEmbeddingPortDependencies, 'recordUsage'> = {}
): EmbeddingPort {
  return createEmbeddingPort({ ...dependencies, recordUsage: createOneShotUsageRecorder(db) });
}
