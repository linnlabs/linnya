import { Router, type RequestHandler, type Response } from 'express';
import type { ZodType } from 'zod';
import {
  CustomApiModelRegistrationCommandSchema,
  CustomApiProviderRefreshCommandSchema,
  CustomApiProviderRemovalCommandSchema,
  CustomApiProviderUpdateCommandSchema,
  CustomCapabilityModelCommandSchema,
  CustomCapabilityProviderUpdateCommandSchema,
  ModelDiscoveryRequestSchema,
} from '@app/schemas';
import {
  DirectProviderConnectionOnboardingCommandSchema,
  DirectProviderCredentialReplacementCommandSchema,
} from '@app/schemas/provider-onboarding';
import { OllamaModelRegistrationCommandSchema } from '@app/schemas/ollama-onboarding';
import {
  ProviderOnboardingError,
  type ProviderOnboardingUseCase,
} from 'src/app-hosts/linnya/application/provider-onboarding';
import {
  CustomApiOnboardingError,
  type CustomApiOnboardingUseCase,
} from 'src/app-hosts/linnya/application/custom-api-onboarding';
import {
  OllamaOnboardingError,
  type OllamaOnboardingUseCase,
} from 'src/app-hosts/linnya/application/ollama-onboarding';
import { ModelDiscoveryService, ModelDiscoveryError } from 'src/domains/model-catalog';

/** 每个入口只允许本用例的业务错误通过，其他异常可能含凭据或上游正文。 */
function onboardingHandler<Code extends string>(
  BusinessError: new (
    code: Code,
    message: string,
    status: number
  ) => Error & {
    code: Code;
    statusCode: number;
  },
  invalidCode: NoInfer<Code>
) {
  return function handle<Command>(
    schema: ZodType<Command>,
    options: {
      invalid: string | ((issue: string | undefined) => string);
      failure: { code: Code; message: string };
      status: 200 | 201 | 204;
      execute(command: Command, response: Response): Promise<unknown>;
    }
  ): RequestHandler {
    return async (request, response) => {
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) {
        const message =
          typeof options.invalid === 'string'
            ? options.invalid
            : options.invalid(parsed.error.issues[0]?.message);
        response.status(400).json({ code: invalidCode, message });
        return;
      }
      try {
        const result = await options.execute(parsed.data, response);
        if (options.status === 204) response.status(204).send();
        else response.status(options.status).json(result);
      } catch (error) {
        if (error instanceof BusinessError) {
          response.status(error.statusCode).json({ code: error.code, message: error.message });
          return;
        }
        response.status(500).json(options.failure);
      }
    };
  };
}

export function createProviderOnboardingRouter(
  useCase: Pick<
    ProviderOnboardingUseCase,
    'configureDirectProvider' | 'replaceDirectProviderCredential'
  >
): Router {
  const router = Router();
  const handle = onboardingHandler(ProviderOnboardingError, 'provider_onboarding.invalid_command');
  router.post(
    '/direct-providers',
    handle(DirectProviderConnectionOnboardingCommandSchema, {
      invalid: 'Provider 连接内容无效',
      failure: { code: 'provider_onboarding.registration_failed', message: 'Provider 连接失败' },
      status: 201,
      execute: command => useCase.configureDirectProvider(command),
    })
  );
  router.put(
    '/direct-providers/credential',
    handle(DirectProviderCredentialReplacementCommandSchema, {
      invalid: 'Provider 密钥内容无效',
      failure: {
        code: 'provider_onboarding.credential_replacement_failed',
        message: 'Provider API Key 更新失败',
      },
      status: 204,
      execute: command => useCase.replaceDirectProviderCredential(command),
    })
  );
  return router;
}

export function createOllamaOnboardingRouter(useCase: OllamaOnboardingUseCase): Router {
  const router = Router();
  const handle = onboardingHandler(OllamaOnboardingError, 'ollama_onboarding.invalid_command');
  router.post(
    '/models',
    handle(OllamaModelRegistrationCommandSchema, {
      invalid: 'Ollama 模型配置内容无效',
      failure: { code: 'ollama_onboarding.registration_failed', message: 'Ollama 模型注册失败' },
      status: 201,
      execute: command => useCase.registerModel(command),
    })
  );
  return router;
}

export function createCustomApiOnboardingRouter(
  useCase: CustomApiOnboardingUseCase,
  discoveryService: ModelDiscoveryService = new ModelDiscoveryService()
): Router {
  const router = Router();
  const handle = onboardingHandler(
    CustomApiOnboardingError,
    'custom_api_onboarding.invalid_command'
  );
  const discover = onboardingHandler(ModelDiscoveryError, 'model_discovery.invalid_request');
  for (const action of ['models', 'test'] as const) {
    router.post(
      `/capabilities/${action}`,
      handle(CustomCapabilityModelCommandSchema, {
        invalid: issue => issue ?? '模型配置内容无效',
        failure: {
          code: 'custom_api_onboarding.registration_failed',
          message: '模型操作失败，请检查连接后重试',
        },
        status: action === 'test' ? 200 : 201,
        execute(command, response) {
          // 断连只取消连接测试，已经开始的模型保存必须完成。
          if (action === 'models') return useCase.registerCapabilityModel(command);
          const controller = new AbortController();
          response.on('close', () => {
            if (!response.writableEnded) controller.abort();
          });
          return useCase.testCapabilityModel(command, controller.signal);
        },
      })
    );
  }
  router.put(
    '/capabilities/providers',
    handle(CustomCapabilityProviderUpdateCommandSchema, {
      invalid: '连接配置无效',
      failure: { code: 'custom_api_onboarding.update_failed', message: '连接保存失败，请重试' },
      status: 200,
      execute: command => useCase.updateCapabilityProvider(command),
    })
  );
  router.delete(
    '/providers',
    handle(CustomApiProviderRemovalCommandSchema, {
      invalid: '自定义模型分组删除参数无效',
      failure: { code: 'custom_api_onboarding.removal_failed', message: '自定义模型分组删除失败' },
      status: 200,
      execute: command => useCase.removeProvider(command),
    })
  );
  router.post(
    '/providers/refresh',
    handle(CustomApiProviderRefreshCommandSchema, {
      invalid: '自定义模型分组刷新参数无效',
      failure: { code: 'custom_api_onboarding.refresh_failed', message: '自定义模型分组刷新失败' },
      status: 200,
      execute: command => useCase.refreshProvider(command),
    })
  );
  router.post(
    '/discover',
    discover(ModelDiscoveryRequestSchema, {
      invalid: '模型探测请求参数无效，请检查 API 地址与格式',
      failure: { code: 'model_discovery.failed', message: '模型列表探测失败' },
      status: 200,
      execute: command => discoveryService.discover(command),
    })
  );
  router.post(
    '/models',
    handle(CustomApiModelRegistrationCommandSchema, {
      invalid: '自定义 API 模型配置内容无效',
      failure: {
        code: 'custom_api_onboarding.registration_failed',
        message: '自定义 API 模型注册失败',
      },
      status: 201,
      execute: command => useCase.registerModel(command),
    })
  );
  router.put(
    '/providers',
    handle(CustomApiProviderUpdateCommandSchema, {
      invalid: '自定义模型分组配置内容无效',
      failure: { code: 'custom_api_onboarding.update_failed', message: '自定义模型分组更新失败' },
      status: 200,
      execute: command => useCase.updateProvider(command),
    })
  );
  return router;
}
