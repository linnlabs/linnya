import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { ModelConfig } from 'src/domains/model-catalog';
import { modelCatalog as defaultCatalog } from 'src/domains/model-catalog';
import {
  defaultProviderOutboundDiagnostics,
  type ProviderOutboundDiagnosticsPort,
} from 'src/domains/provider-diagnostics/features/provider-outbound';
import {
  orderRerankingItems,
  RerankingFailure,
  type RerankingPort,
  validateRerankingResult,
} from 'src/domains/model-inference';
import { classifyAiSdkFailure } from '@linnlabs/linnkit-provider-ai-sdk';
import { createOneShotUsageRecorder, runMeteredProviderCall, type OneShotUsageRecorder } from '../../token-accounting';
import type { rerankWithAiSdk } from '../capabilities/ai-sdk/orchestration/rerankWithAiSdk';

export interface RerankingModelCatalog {
  initialize(): Promise<void>;
  getModel(id: string): ModelConfig | undefined;
  resolveCredential(modelId: string): string | undefined;
}

export interface CreateRerankingPortDependencies {
  readonly recordUsage: OneShotUsageRecorder;
  readonly catalog?: RerankingModelCatalog;
  readonly invoke?: typeof rerankWithAiSdk;
  readonly outbound_diagnostics?: ProviderOutboundDiagnosticsPort;
}

export function createRerankingPort(
  dependencies: CreateRerankingPortDependencies
): RerankingPort {
  const catalog = dependencies.catalog ?? defaultCatalog;
  const invoke: typeof rerankWithAiSdk = dependencies.invoke ?? (async (route, request) => {
    const { rerankWithAiSdk } = await import('../capabilities/ai-sdk/orchestration/rerankWithAiSdk');
    return rerankWithAiSdk(route, request);
  });
  const host = {
    recordUsage: dependencies.recordUsage,
    diagnostics: dependencies.outbound_diagnostics ?? defaultProviderOutboundDiagnostics,
  };
  return {
    async rerank(request) {
      await catalog.initialize();
      const model = catalog.getModel(request.modelId);
      if (!model) {
        throw new RerankingFailure(
          'protocol',
          'model_not_found',
          false,
          `Reranking 模型 '${request.modelId}' 不存在`
        );
      }
      const route = model.reranking_route;
      if (!route) {
        throw new RerankingFailure(
          'protocol',
          'route_missing',
          false,
          `Reranking 模型 '${request.modelId}' 缺少 reranking_route`
        );
      }
      const credential = catalog.resolveCredential(request.modelId);
      if (!credential) {
        throw new RerankingFailure(
          'protocol',
          'credential_missing',
          false,
          `Reranking 模型 '${request.modelId}' 缺少凭据`
        );
      }
      return runMeteredProviderCall(host, {
        purpose: request.purpose,
        signal: request.signal,
        outbound: {
          attempt_id: randomUUID(),
          operation: 'reranking',
          route: {
            model_id: request.modelId,
            endpoint_id: route.endpoint_id,
            endpoint_model_id: route.endpoint_model_id,
            api_surface: route.api_surface,
            capability_id: route.capability_id,
          },
          input: {
            kind: 'reranking',
            document_count: request.documents.length,
            ...(request.topN === undefined ? {} : { requested_top_n: request.topN }),
          },
        },
        async request(reportUsage) {
          const result = await invoke(
            {
              providerModelId: route.endpoint_model_id,
              baseUrl: route.base_url,
              apiKey: credential,
            },
            request
          );
          reportUsage(result.usage);
          validateRerankingResult(request.documents.length, result.ranking);
          return { ...result, ranking: orderRerankingItems(result.ranking) };
        },
        classifyError(cause) {
          if (cause instanceof RerankingFailure) return { failure: cause, error: cause };
          const failure = classifyAiSdkFailure(cause, request.signal);
          return {
            failure,
            error: new RerankingFailure(
              failure.kind,
              failure.code,
              failure.retryable,
              `Reranking Provider 调用失败：${failure.code}`
            ),
          };
        },
        reject: (code, message) => new RerankingFailure('protocol', code, false, message),
      });
    },
  };
}

/** 交给业务使用的重排端口，用量写入传入的工作区数据库。 */
export function createMeteredRerankingPort(
  db: Database.Database,
  dependencies: Omit<CreateRerankingPortDependencies, 'recordUsage'> = {}
): RerankingPort {
  return createRerankingPort({ ...dependencies, recordUsage: createOneShotUsageRecorder(db) });
}
