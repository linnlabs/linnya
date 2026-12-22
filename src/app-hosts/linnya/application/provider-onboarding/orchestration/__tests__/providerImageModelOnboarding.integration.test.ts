import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStatefulProviderOnboardingStorage } from './fixtures/providerOnboardingStateFixture';

const state = vi.hoisted(() => ({ directory: '' }));
vi.mock('src/shared/utils/pathManager', () => ({
  pathManager: {
    getUserModelsConfigPath: async () => path.join(state.directory, 'user_models.json'),
  },
}));

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/** 每次打开都是一次“重启”：清模块缓存，从磁盘重新读用户模型并走准入。 */
async function open() {
  vi.resetModules();
  const [
    { ModelCatalogRegistry },
    { createFileCredentialStorage },
    { createProviderOnboardingUseCase },
    { providerCatalog },
    { providerOnboardingRuntimeBindingRegistry },
    { createImageGenerationPort },
    { createDefaultModelRequestCredentialResolver },
    { generateImageWithAiSdk },
  ] = await Promise.all([
    import('src/domains/model-catalog/registry/modelCatalogRegistry'),
    import('src/infra/adapters/credential-storage/file/createFileCredentialStorage'),
    import('../createProviderOnboardingUseCase'),
    import('@linnya/provider-catalog'),
    import('src/app-hosts/linnya/adapters/inference'),
    import('src/app-hosts/linnya/adapters/image-generation/orchestration/createImageGenerationPort'),
    import('src/app-hosts/linnya/adapters/model-request-auth'),
    import('src/app-hosts/linnya/adapters/image-generation/capabilities/ai-sdk/orchestration/generateImageWithAiSdk'),
  ]);
  const catalog = ModelCatalogRegistry.getInstance();
  catalog.installEndpointCredentialStorage(
    createFileCredentialStorage(path.join(state.directory, 'credentials.json'))
  );
  await catalog.initialize();
  return {
    catalog,
    providerCatalog,
    createUseCase(configurations: ReturnType<typeof createStatefulProviderOnboardingStorage>['configurations']) {
      let id = 0;
      return createProviderOnboardingUseCase({
        discoveredModels: { readAvailable: () => undefined },
        providerCatalog,
        runtimeBindings: providerOnboardingRuntimeBindingRegistry,
        modelCatalog: catalog,
        providerConfigurations: configurations,
        providerAccounts: { findConnectedAccountId: () => undefined },
        accountModels: { discoverModels: async () => [] },
        modelRemoval: { remove: async () => undefined },
        idFactory: { create: () => `google-image-${++id}` },
      });
    },
    createPort(fetch: typeof globalThis.fetch) {
      return createImageGenerationPort({
        recordUsage: () => undefined,
        catalog,
        credentialResolver: createDefaultModelRequestCredentialResolver({
          catalog,
          providerAccounts: { resolve: async () => { throw new Error('no provider accounts in this test'); } },
        }),
        invoke: (resolved, request) => generateImageWithAiSdk(resolved, request, { fetch }),
      });
    },
  };
}

beforeEach(async () => {
  state.directory = await fs.mkdtemp(path.join(os.tmpdir(), 'linnya-provider-image-onboarding-'));
  vi.stubEnv(
    'MODEL_REGISTRY_DEFAULTS_PATH',
    path.resolve('src/domains/model-catalog/features/default-catalog/assets/default_models.json')
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(state.directory, { recursive: true, force: true });
});

describe('正式 Provider 生图模型接入', () => {
  it('Google 一把 Key 同时用于对话与生图，生图模型重启后仍准入，并经官方包按宽高比出图', async () => {
    const storage = createStatefulProviderOnboardingStorage();
    let app = await open();
    const google = app.providerCatalog.getConnection('google')?.connection;
    const chatModelId = google?.models[0]?.id;
    const imageModelIds = google?.image_models?.map(model => model.id) ?? [];
    if (!chatModelId || imageModelIds.length < 2) throw new Error('Google 目录缺少对话或生图模型');
    expect(google?.models.map(model => model.id)).not.toEqual(expect.arrayContaining(imageModelIds));

    const useCase = app.createUseCase(storage.configurations);
    await useCase.registerDirectProviderModel({
      provider_connection_definition_id: 'google',
      provider_model_id: chatModelId,
      api_key: 'fixture-google-key',
    });
    const first = await useCase.registerDirectProviderModel({
      provider_connection_definition_id: 'google',
      provider_model_id: imageModelIds[0],
    });
    await useCase.registerDirectProviderModel({
      provider_connection_definition_id: 'google',
      provider_model_id: imageModelIds[1],
    });
    await expect(
      useCase.registerDirectProviderModel({
        provider_connection_definition_id: 'google',
        provider_model_id: imageModelIds[0],
      })
    ).rejects.toMatchObject({ code: 'provider_onboarding.model_already_registered' });

    // 两类模型各一个 endpoint（route profile 不同），第二个生图模型复用生图 endpoint，凭据是同一份。
    const endpoints = app.catalog.getInferenceEndpoints();
    expect(endpoints.map(endpoint => endpoint.route_profile_id).sort()).toEqual([
      'google_generative_ai',
      'google_image_generation',
    ]);
    expect(new Set(endpoints.map(endpoint => JSON.stringify(endpoint.credential_reference))).size).toBe(1);
    expect(storage.readConfiguredProvider()?.models).toHaveLength(3);

    app = await open();
    const imageModel = app.catalog.getModel(first.model_id);
    expect(imageModel).toMatchObject({
      model_name: imageModelIds[0],
      capabilities: ['image_generation'],
      image_generation_route: {
        capability_id: 'ai-sdk:google-image-generation',
        auth_profile: 'api_key',
        base_url: 'https://generativelanguage.googleapis.com/v1beta',
        endpoint_model_id: imageModelIds[0],
      },
      image_generation: { allowed_aspect_ratios: expect.arrayContaining(['1:1', '16:9']) },
    });
    expect(JSON.stringify(await fs.readFile(path.join(state.directory, 'user_models.json'), 'utf8')))
      .not.toContain('fixture-google-key');

    const requests: { url: string; key: string | null; aspectRatio: unknown }[] = [];
    const port = app.createPort(vi.fn(async (input, init) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      requests.push({
        url: String(input),
        key: new Headers(init?.headers).get('x-goog-api-key'),
        aspectRatio: body.generationConfig?.imageConfig?.aspectRatio,
      });
      return new Response(JSON.stringify({
        candidates: [{
          content: { role: 'model', parts: [{ inlineData: { mimeType: 'image/png', data: TINY_PNG_BASE64 } }] },
          finishReason: 'STOP',
        }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    const result = await port.generate({
      purpose: 'fixture.call',
      modelId: first.model_id,
      prompt: '一张横幅',
      shape: { kind: 'aspect_ratio', aspectRatio: '16:9' },
      count: 1,
    });

    expect(result.images).toHaveLength(1);
    expect(requests).toEqual([{
      url: `https://generativelanguage.googleapis.com/v1beta/models/${imageModelIds[0]}:generateContent`,
      key: 'fixture-google-key',
      aspectRatio: '16:9',
    }]);
  });
});
