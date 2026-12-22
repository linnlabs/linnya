import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { projectProviderErrorExcerpt } from '@linnlabs/linnkit-provider-ai-sdk';
import { Logger } from 'src/shared/logger';
import type { ModelConfig } from 'src/domains/model-catalog';
import { modelCatalog as defaultCatalog } from 'src/domains/model-catalog';
import {
  ImageGenerationFailure,
  resolveImageGenerationShape,
  type ImageGenerationPort,
  validateImageGenerationRequest,
  validateImageGenerationResult,
} from 'src/domains/image-generation';
import {
  defaultProviderOutboundDiagnostics,
  type ProviderOutboundDiagnosticsPort,
} from 'src/domains/provider-diagnostics/features/provider-outbound';
import type { generateImageWithAiSdk } from '../capabilities/ai-sdk/orchestration/generateImageWithAiSdk';
import { classifyImageGenerationFailure } from '../capabilities/ai-sdk/functions/classifyImageGenerationFailure';
import {
  createDefaultModelRequestCredentialResolver,
  ModelRequestCredentialError,
  type ModelRequestCredential,
  type ModelRequestCredentialResolver,
} from '../../model-request-auth';
import { createOneShotUsageRecorder, runMeteredProviderCall, type OneShotUsageRecorder } from '../../token-accounting';

export interface ImageGenerationModelCatalog {
  initialize(): Promise<void>;
  getModel(id: string): ModelConfig | undefined;
}

export interface CreateImageGenerationPortDependencies {
  readonly recordUsage: OneShotUsageRecorder;
  readonly catalog?: ImageGenerationModelCatalog;
  readonly credentialResolver?: ModelRequestCredentialResolver;
  readonly invoke?: typeof generateImageWithAiSdk;
  readonly outbound_diagnostics?: ProviderOutboundDiagnosticsPort;
}

const logger = new Logger('ImageGeneration');

export function createImageGenerationPort(
  dependencies: CreateImageGenerationPortDependencies
): ImageGenerationPort {
  const catalog: ImageGenerationModelCatalog = dependencies.catalog ?? defaultCatalog;
  const credentialResolver =
    dependencies.credentialResolver ?? createDefaultModelRequestCredentialResolver();
  const invoke: typeof generateImageWithAiSdk = dependencies.invoke ?? (async (route, request) => {
    const { generateImageWithAiSdk } = await import('../capabilities/ai-sdk/orchestration/generateImageWithAiSdk');
    return generateImageWithAiSdk(route, request);
  });
  const host = {
    recordUsage: dependencies.recordUsage,
    diagnostics: dependencies.outbound_diagnostics ?? defaultProviderOutboundDiagnostics,
  };
  return {
    async generate(request) {
      validateImageGenerationRequest(request);
      await catalog.initialize();
      const model = catalog.getModel(request.modelId);
      if (!model) {
        throw new ImageGenerationFailure(
          'protocol',
          'model_not_found',
          false,
          `图片生成模型 '${request.modelId}' 不存在`
        );
      }
      const route = model.image_generation_route;
      if (!route) {
        throw new ImageGenerationFailure(
          'protocol',
          'route_missing',
          false,
          `图片生成模型 '${request.modelId}' 缺少 image_generation_route`
        );
      }
      const shape = resolveImageGenerationShape(request.shape, model.image_generation);
      let credential: ModelRequestCredential | undefined;
      if (route.auth_profile !== 'none') {
        try {
          credential = await credentialResolver.resolve({
            model_id: request.modelId,
            endpoint_id: route.endpoint_id,
            auth_profile: route.auth_profile,
          });
        } catch (error: unknown) {
          if (!(error instanceof ModelRequestCredentialError)) throw error;
          throw new ImageGenerationFailure(
            'protocol',
            'credential_missing',
            false,
            `图片生成模型 '${request.modelId}' 缺少凭据`
          );
        }
        if (credential.profile !== route.auth_profile || !credential.secret.trim()) {
          throw new ImageGenerationFailure(
            'protocol',
            'credential_missing',
            false,
            `图片生成模型 '${request.modelId}' 缺少凭据`
          );
        }
      }

      const attemptId = randomUUID();
      return runMeteredProviderCall(host, {
        purpose: request.purpose,
        signal: request.signal,
        outbound: {
          attempt_id: attemptId,
          operation: 'image_generation',
          route: {
            model_id: request.modelId,
            endpoint_id: route.endpoint_id,
            endpoint_model_id: route.endpoint_model_id,
            api_surface: route.api_surface,
            capability_id: route.capability_id,
          },
          input: { kind: 'image_generation', requested_image_count: request.count },
        },
        async request() {
          const result = await invoke(
            {
              route,
              ...(credential
                ? {
                    apiKey: credential.secret,
                    ...(credential.request_headers ? { headers: credential.request_headers } : {}),
                  }
                : {}),
            },
            { ...request, shape }
          );
          validateImageGenerationResult(request.count, result);
          return result;
        },
        classifyError(cause) {
          if (cause instanceof ImageGenerationFailure) return { failure: cause, error: cause };
          const failure = classifyImageGenerationFailure(cause, request.signal);
          // 分类只剩 provider_http_<状态码>，同一请求被反复拒绝时看不出原因；与文字生成同一做法，
          // 把 package 脱敏限长后的拒绝说明只写进诊断日志。服务方可能在说明里回显请求原文，
          // 所以它不进 outbound 快照、失败合同和界面。用户取消不是失败，不记。
          if (failure.kind !== 'aborted') {
            const providerErrorExcerpt = projectProviderErrorExcerpt(cause);
            logger.warn('图片生成 Provider 调用失败', {
              attempt_id: attemptId,
              endpoint_id: route.endpoint_id,
              endpoint_model_id: route.endpoint_model_id,
              failure_kind: failure.kind,
              failure_code: failure.code,
              retryable: failure.retryable,
              ...(providerErrorExcerpt === undefined
                ? {}
                : { provider_error_excerpt: providerErrorExcerpt }),
            });
          }
          return {
            failure,
            error: new ImageGenerationFailure(
              failure.kind,
              failure.code,
              failure.retryable,
              `图片生成 Provider 调用失败：${failure.code}`
            ),
          };
        },
        reject: (code, message) => new ImageGenerationFailure('protocol', code, false, message),
      });
    },
  };
}

/** 交给业务使用的图片端口，用量写入传入的工作区数据库。 */
export function createMeteredImageGenerationPort(
  db: Database.Database,
  dependencies: Omit<CreateImageGenerationPortDependencies, 'recordUsage'> = {}
): ImageGenerationPort {
  return createImageGenerationPort({ ...dependencies, recordUsage: createOneShotUsageRecorder(db) });
}
