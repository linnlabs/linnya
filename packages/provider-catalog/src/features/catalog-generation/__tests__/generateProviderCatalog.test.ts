import { describe, expect, it } from 'vitest';
import { ModelsDevSourceSchema } from '../../catalog-admission/definitions/modelsDevSource';
import { parseModelsDevCatalogSource } from '../../catalog-admission';
import { generateProviderCatalog } from '../generateProviderCatalog';

function sourceProvider(id: string, models: Record<string, unknown>) {
  return {
    id,
    name: id,
    npm: '@ai-sdk/openai-compatible',
    api: `https://api.${id}.example/v1`,
    models,
  };
}

function sourceModel(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    tool_call: true,
    modalities: { input: ['text'], output: ['text'] },
    limit: { context: 256_000, input: 200_000, output: 16_384 },
    ...overrides,
  };
}

function makeSource() {
  return ModelsDevSourceSchema.parse({
    openai: sourceProvider('openai', {
      'gpt-test': sourceModel('gpt-test', {
        reasoning: true,
        modalities: { input: ['text', 'image'], output: ['text'] },
      }),
      'gpt-image': sourceModel('gpt-image', {
        modalities: { input: ['text'], output: ['image'] },
        limit: { context: 0, input: 0, output: 0 },
      }),
    }),
    'opencode-go': sourceProvider(
      'opencode-go',
      Object.fromEntries(
        [
          'grok-4.7',
          'deepseek-v4.1-flash',
          'gpt-6-luna',
          'gpt-5.6-luna',
          'muse-spark-1.3-contributor',
          'muse-spark-1.2-contributor',
          'claude-haiku-5-5',
          'minimax-m3',
          'qwen4-max',
          'qwen3.8-max',
          'qwen3.8-flash',
          'qwen3.7-plus',
          'glm-5.3',
        ].map(modelId => [modelId, sourceModel(modelId, { reasoning: true })])
      )
    ),
    anthropic: sourceProvider('anthropic', {
      'claude-test': sourceModel('claude-test'),
    }),
    google: sourceProvider('google', { 'gemini-test': sourceModel('gemini-test') }),
    deepseek: sourceProvider('deepseek', {
      'deepseek-test': sourceModel('deepseek-test', {
        limit: { context: 128_000, input: 256_000, output: 8_192 },
      }),
      'deepseek-old': sourceModel('deepseek-old', { status: 'deprecated' }),
    }),
    moonshotai: sourceProvider('moonshotai', {
      'kimi-test': sourceModel('kimi-test', { status: 'beta' }),
    }),
    alibaba: sourceProvider('alibaba', { 'qwen-test': sourceModel('qwen-test') }),
    minimax: sourceProvider('minimax', { 'minimax-test': sourceModel('minimax-test') }),
    mistral: sourceProvider('mistral', {
      'mistral-test': sourceModel('mistral-test'),
      'mistral-embed': sourceModel('mistral-embed', { tool_call: false }),
    }),
    xai: sourceProvider('xai', {
      'grok-test': sourceModel('grok-test', {
        reasoning: true,
        modalities: { input: ['text', 'image'], output: ['text'] },
      }),
      'grok-image': sourceModel('grok-image', { tool_call: false }),
    }),
    groq: sourceProvider('groq', {
      'groq-agent': sourceModel('groq-agent', { reasoning: true }),
      'groq-audio': sourceModel('groq-audio', { tool_call: false }),
    }),
    cerebras: sourceProvider('cerebras', {
      'cerebras-agent': sourceModel('cerebras-agent', { reasoning: true }),
    }),
    openrouter: sourceProvider('openrouter', {
      'openrouter-agent': sourceModel('openrouter-agent', { reasoning: true }),
      'openrouter-image': sourceModel('openrouter-image', { tool_call: false }),
    }),
    'fireworks-ai': sourceProvider('fireworks-ai', {
      'fireworks-agent': sourceModel('fireworks-agent', { reasoning: true }),
    }),
    togetherai: sourceProvider('togetherai', {
      'together-agent': sourceModel('together-agent', { reasoning: true }),
    }),
    deepinfra: sourceProvider('deepinfra', {
      'deepinfra-agent': sourceModel('deepinfra-agent', { reasoning: true }),
      'deepinfra-image': sourceModel('deepinfra-image', { tool_call: false }),
    }),
    cohere: sourceProvider('cohere', {
      'cohere-agent': sourceModel('cohere-agent', { reasoning: true }),
    }),
    siliconflow: sourceProvider('siliconflow', {
      'siliconflow-agent': sourceModel('siliconflow-agent', { reasoning: true }),
    }),
    'siliconflow-cn': sourceProvider('siliconflow-cn', {
      'siliconflow-cn-agent': sourceModel('siliconflow-cn-agent', { reasoning: true }),
    }),
    zai: sourceProvider('zai', {
      'glm-agent': sourceModel('glm-agent', { reasoning: true }),
    }),
    'ollama-cloud': sourceProvider('ollama-cloud', {
      'glm-cloud': sourceModel('glm-cloud', {
        reasoning: true,
        modalities: { input: ['text', 'image'], output: ['text'] },
      }),
    }),
    nvidia: sourceProvider('nvidia', {
      'nemotron-agent': sourceModel('nemotron-agent', { reasoning: true }),
      'nvidia-embedding': sourceModel('nvidia-embedding', { tool_call: false }),
    }),
    modelscope: sourceProvider('modelscope', {
      'modelscope-agent': sourceModel('modelscope-agent', { reasoning: true }),
    }),
  });
}

const generation = {
  id: 'fixture-generation',
  source_url: 'https://models.dev/api.json',
  source_sha256: 'a'.repeat(64),
  synced_at: '2026-08-20T00:00:00.000Z',
  policy_version: 1,
} as const;

describe('generateProviderCatalog', () => {
  it('发布同步隔离未准入供应商的 schema 变化，并将 alpha 模型标为预发布', () => {
    const source = makeSource();
    const projections = generateProviderCatalog(parseModelsDevCatalogSource({
      ...source,
      google: sourceProvider('google', {
        'gemini-alpha': sourceModel('gemini-alpha', { status: 'alpha' }),
        'gemini-4-argon': sourceModel('gemini-4-argon'),
      }),
      'google-vertex': { models: { future: { status: 'new-upstream-status' } } },
    }), generation);
    const models = projections.publicCatalog.providers
      .find(provider => provider.id === 'google')?.connections[0]?.models;

    expect(models).toEqual([
      expect.objectContaining({ id: 'gemini-alpha', release_status: 'preview' }),
    ]);
    expect(projections.runtimeBindings.bindings.some(
      binding => binding.provider_definition_id === 'google-vertex'
    )).toBe(false);
  });

  it('发布同步仍拒绝已准入供应商的未知状态与缺失资料', () => {
    const source = makeSource();
    expect(() => parseModelsDevCatalogSource({
      ...source,
      google: sourceProvider('google', {
        invalid: sourceModel('invalid', { status: 'unknown' }),
      }),
    })).toThrow();
    const missingGoogle = Object.fromEntries(
      Object.entries(source).filter(([id]) => id !== 'google')
    );
    expect(() => generateProviderCatalog(parseModelsDevCatalogSource(missingGoogle), generation))
      .toThrow('models.dev 缺少已准入 Provider: google');
  });

  it('显式未验收的 Go Google 模型不进入目录，也不会落到默认 Chat 协议', () => {
    const source = makeSource();
    source['opencode-go'].models['gemini-4-argon-contributor'] = sourceModel(
      'gemini-4-argon-contributor',
      { provider: { npm: '@ai-sdk/google' } }
    );
    const projections = generateProviderCatalog(source, generation);
    const go = projections.publicCatalog.providers.find(provider => provider.id === 'opencode-go');
    expect(go?.connections[0]?.models.map(model => model.id))
      .not.toContain('gemini-4-argon-contributor');
    const binding = projections.runtimeBindings.bindings.find(
      candidate => candidate.provider_definition_id === 'opencode-go'
    );
    expect(binding?.default_base_url).toBe('https://opencode.ai/inference/go/v1');
    expect(binding?.model_route_bindings?.some(
      candidate => candidate.model_id === 'gemini-4-argon-contributor'
    )).toBe(false);
  });

  it('把外部模型事实和 Linnya 已验收 runtime binding 生成成两个投影', () => {
    const projections = generateProviderCatalog(makeSource(), generation);
    const findConnection = (providerId: string, connectionId = providerId) =>
      projections.publicCatalog.providers
        .find(provider => provider.id === providerId)
        ?.connections.find(connection => connection.id === connectionId);
    const openaiBrand = projections.publicCatalog.providers.find(
      provider => provider.id === 'openai'
    );
    const openai = findConnection('openai', 'openai-api');
    const chatgpt = findConnection('openai', 'openai-chatgpt-subscription');
    const opencodeGo = findConnection('opencode-go');
    const deepseek = findConnection('deepseek');
    const mistral = findConnection('mistral');
    const xai = findConnection('xai');
    const groq = findConnection('groq');
    const cerebras = findConnection('cerebras');
    const openrouter = findConnection('openrouter');
    const fireworks = findConnection('fireworks');
    const kimiCode = findConnection('moonshot', 'kimi-code');
    const glmCodingPlan = findConnection('zai', 'glm-coding-plan');
    const ollamaBrand = projections.publicCatalog.providers.find(
      provider => provider.id === 'ollama'
    );
    const ollamaLocal = findConnection('ollama');
    const ollamaCloud = findConnection('ollama', 'ollama-cloud');
    const allConnections = projections.publicCatalog.providers.flatMap(
      provider => provider.connections
    );
    const officialProviderCohort = allConnections.filter(connection =>
      ['togetherai', 'deepinfra', 'cohere'].includes(connection.id)
    );
    const compatibleProviders = allConnections.filter(connection =>
      ['siliconflow', 'siliconflow-cn', 'nvidia', 'modelscope'].includes(connection.id)
    );
    const zaiBinding = projections.runtimeBindings.bindings.find(
      binding => binding.provider_connection_definition_id === 'zai-api-global'
    );
    const deepseekBinding = projections.runtimeBindings.bindings.find(
      binding => binding.provider_definition_id === 'deepseek'
    );
    const opencodeGoBinding = projections.runtimeBindings.bindings.find(
      binding => binding.provider_definition_id === 'opencode-go'
    );
    const ollamaCloudBinding = projections.runtimeBindings.bindings.find(
      binding => binding.provider_connection_definition_id === 'ollama-cloud'
    );

    expect(openai?.models).toEqual([
      expect.objectContaining({
        id: 'gpt-test',
        capabilities: { image_input: true, tool_call: true, reasoning: true },
      }),
    ]);
    expect(openaiBrand?.connections.map(connection => connection.id)).toEqual([
      'openai-api',
      'openai-chatgpt-subscription',
    ]);
    expect(ollamaBrand?.connections.map(connection => connection.id)).toEqual([
      'ollama',
      'ollama-cloud',
    ]);
    expect(ollamaLocal).toEqual(
      expect.objectContaining({
        display_name: 'Ollama 本地',
        kind: 'local_runtime',
        model_discovery: 'local_runtime',
      })
    );
    expect(ollamaCloud).toEqual(
      expect.objectContaining({
        display_name: 'Ollama Cloud',
        setup_help_url: 'https://ollama.com/settings/keys',
        kind: 'direct',
        model_discovery: 'bundled',
        models: [
          expect.objectContaining({
            id: 'glm-cloud',
            capabilities: { image_input: true, tool_call: true, reasoning: true },
          }),
        ],
      })
    );
    expect(ollamaCloudBinding).toEqual(
      expect.objectContaining({
        default_base_url: 'https://ollama.com',
        default_route_profile_id: 'ollama_chat',
        supported_route_profile_ids: ['ollama_chat'],
      })
    );
    expect(chatgpt).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        setup_fields: [
          {
            id: 'authorization',
            kind: 'oauth',
            required: true,
            label: '使用 ChatGPT 登录',
          },
        ],
        model_discovery: 'account_catalog',
        models: [],
      })
    );
    expect(kimiCode).toEqual(
      expect.objectContaining({
        display_name: 'Kimi Code',
        badge: '会员',
        setup_help_url: 'https://www.kimi.com/code/docs/',
        models: expect.arrayContaining([
          expect.objectContaining({ id: 'k3', context_window_tokens: 1_048_576 }),
          expect.objectContaining({ id: 'k3-256k', context_window_tokens: 262_144 }),
          expect.objectContaining({ id: 'kimi-for-coding' }),
          expect.objectContaining({ id: 'kimi-for-coding-highspeed' }),
        ]),
      })
    );
    expect(glmCodingPlan).toEqual(
      expect.objectContaining({
        display_name: 'GLM Coding Plan',
        release_status: 'hidden',
        models: [
          expect.objectContaining({ id: 'glm-5.3', max_output_tokens: 131_072 }),
          expect.objectContaining({
            id: 'glm-5.3-flash',
            capabilities: expect.objectContaining({ image_input: true }),
          }),
        ],
      })
    );
    expect(
      projections.runtimeBindings.bindings.find(
        binding => binding.provider_connection_definition_id === 'openai-chatgpt-subscription'
      )
    ).toEqual(
      expect.objectContaining({
        default_base_url: 'https://chatgpt.com/backend-api/codex',
        default_route_profile_id: 'chatgpt_codex_responses',
        source_catalog_observation: {
          package_name: '@ai-sdk/openai@4.0.50',
          api_url: 'https://chatgpt.com/backend-api',
        },
      })
    );
    expect(opencodeGo).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        setup_fields: [{ id: 'api_key', kind: 'secret', required: true, label: 'API Key' }],
        models: expect.arrayContaining([
          expect.objectContaining({ id: 'glm-5.3' }),
          expect.objectContaining({ id: 'gpt-5.6-luna' }),
          expect.objectContaining({ id: 'qwen3.8-max' }),
        ]),
      })
    );
    expect(opencodeGoBinding).toEqual(
      expect.objectContaining({
        default_route_profile_id: 'openai_compatible_chat',
        supported_route_profile_ids: [
          'openai_compatible_chat',
          'openai_responses',
          'anthropic_messages',
        ],
        model_route_bindings: expect.arrayContaining([
          expect.objectContaining({
            model_id: 'gpt-5.6-luna',
            route_profile_id: 'openai_responses',
          }),
          expect.objectContaining({
            model_id: 'qwen3.8-max',
            route_profile_id: 'anthropic_messages',
          }),
        ]),
      })
    );
    expect(deepseek).toEqual(
      expect.objectContaining({
        setup_help_url: 'https://platform.deepseek.com/api_keys',
        models: [
          expect.objectContaining({
            id: 'deepseek-test',
            context_window_tokens: 128_000,
            max_input_tokens: 128_000,
          }),
        ],
      })
    );
    expect(mistral).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'mistral-test' })],
      })
    );
    expect(xai).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        models: [
          expect.objectContaining({
            id: 'grok-test',
            capabilities: { image_input: true, tool_call: true, reasoning: true },
          }),
        ],
      })
    );
    expect(groq).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'groq-agent' })],
      })
    );
    expect(cerebras).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'cerebras-agent' })],
      })
    );
    expect(openrouter).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        setup_help_url: 'https://openrouter.ai/settings/keys',
        models: [expect.objectContaining({ id: 'openrouter-agent' })],
      })
    );
    expect(fireworks).toEqual(
      expect.objectContaining({
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'fireworks-agent' })],
      })
    );
    expect(officialProviderCohort).toEqual([
      expect.objectContaining({
        id: 'togetherai',
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'together-agent' })],
      }),
      expect.objectContaining({
        id: 'deepinfra',
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'deepinfra-agent' })],
      }),
      expect.objectContaining({
        id: 'cohere',
        release_status: 'preview',
        models: [expect.objectContaining({ id: 'cohere-agent' })],
      }),
    ]);
    expect(
      projections.runtimeBindings.bindings
        .filter(binding =>
          ['togetherai', 'deepinfra', 'cohere'].includes(binding.provider_definition_id)
        )
        .map(binding => binding.default_route_profile_id)
    ).toEqual(['togetherai_chat', 'deepinfra_chat', 'cohere_chat']);
    expect(compatibleProviders).toHaveLength(4);
    expect(compatibleProviders).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'siliconflow', release_status: 'preview' }),
        expect.objectContaining({ id: 'siliconflow-cn', release_status: 'preview' }),
        expect.objectContaining({ id: 'nvidia', release_status: 'preview' }),
        expect.objectContaining({ id: 'modelscope', release_status: 'preview' }),
      ])
    );
    expect(
      projections.runtimeBindings.bindings
        .filter(binding =>
          ['siliconflow', 'siliconflow-cn', 'nvidia', 'modelscope'].includes(
            binding.provider_definition_id
          )
        )
        .map(binding => binding.default_route_profile_id)
    ).toEqual([
      'openai_compatible_chat',
      'openai_compatible_chat',
      'openai_compatible_chat',
      'openai_compatible_chat',
    ]);
    expect(zaiBinding).toEqual(
      expect.objectContaining({
        provider_definition_id: 'zai',
        provider_connection_definition_id: 'zai-api-global',
        default_route_profile_id: 'zai_chat',
      })
    );
    expect(
      projections.runtimeBindings.bindings.find(
        binding => binding.provider_connection_definition_id === 'glm-coding-plan'
      )
    ).toEqual(
      expect.objectContaining({
        default_base_url: 'https://open.bigmodel.cn/api/coding/paas/v4',
        default_route_profile_id: 'zai_chat',
      })
    );
    expect(deepseekBinding).toEqual(
      expect.objectContaining({
        default_route_profile_id: 'deepseek_chat',
        source_catalog_observation: {
          package_name: '@ai-sdk/openai-compatible',
          api_url: 'https://api.deepseek.example/v1',
        },
      })
    );
    expect(projections.runtimeBindings.generation_id).toBe(projections.publicCatalog.generation.id);
  });

  it('拒绝已准入 Provider 的 source key/id 分叉', () => {
    const source = makeSource();
    const invalid = ModelsDevSourceSchema.parse({
      ...source,
      deepseek: { ...source.deepseek, id: 'not-deepseek' },
    });
    expect(() => generateProviderCatalog(invalid, generation)).toThrow(/key\/id 不一致/);
  });

  it('混合协议目录拒绝未经审查的模型 provider 覆盖，不静默使用默认 route', () => {
    const source = makeSource();
    source['opencode-go'].models['new-messages-model'] = {
      ...source['opencode-go'].models['glm-5.3'],
      id: 'new-messages-model',
      provider: { npm: '@ai-sdk/anthropic' },
    };

    expect(() => generateProviderCatalog(source, generation)).toThrow(
      /provider 覆盖缺少已审查 route: new-messages-model/
    );

    // 已弃用模型不再进入公开目录，不应要求重新准入其历史协议。
    source['opencode-go'].models['new-messages-model'].status = 'deprecated';
    expect(() => generateProviderCatalog(source, generation)).not.toThrow();
  });

  it('审查后的新模型使用显式协议，已撤下的历史模型不重新进入双投影', () => {
    const source = makeSource();
    source['opencode-go'].models['grok-4.7'].provider = { npm: '@ai-sdk/openai' };
    source['opencode-go'].models['qwen3.8-flash'].provider = { npm: '@ai-sdk/anthropic' };
    for (const modelId of ['qwen3.7-max', 'qwen3.6-plus']) {
      source['opencode-go'].models[modelId] = {
        ...source['opencode-go'].models['qwen3.7-plus'],
        id: modelId,
        status: 'deprecated',
      };
    }

    const projections = generateProviderCatalog(source, generation);
    const connection = projections.publicCatalog.providers
      .find(provider => provider.id === 'opencode-go')
      ?.connections.find(candidate => candidate.id === 'opencode-go');
    const binding = projections.runtimeBindings.bindings.find(
      candidate => candidate.provider_connection_definition_id === 'opencode-go'
    );

    expect(connection).toBeDefined();
    expect(binding?.model_route_bindings?.filter(model => model.input_policy)).toEqual([{
      model_id: 'deepseek-v4.1-flash',
      base_url: 'https://opencode.ai/inference/go/v1',
      route_profile_id: 'openai_compatible_chat',
      input_policy: { tool_result_image: true },
    }]);
    for (const modelId of ['qwen3.7-max', 'qwen3.6-plus']) {
      expect(connection?.models.map(model => model.id)).not.toContain(modelId);
      expect(binding?.model_route_bindings?.map(model => model.model_id)).not.toContain(modelId);
    }
    expect(binding?.model_route_bindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ model_id: 'grok-4.7', route_profile_id: 'openai_responses' }),
        expect.objectContaining({
          model_id: 'qwen3.8-flash',
          route_profile_id: 'anthropic_messages',
        }),
      ])
    );
  });

  it('只写已登记 OpenAI 兼容路径的 Go 覆盖按默认 route 接纳，其他覆盖仍要逐个审查', () => {
    const source = makeSource();
    source['opencode-go'].models['glm-5.3'].provider = { api: 'https://opencode.ai/inference/go/openai/v1' };
    const projections = generateProviderCatalog(source, generation);
    const connection = projections.publicCatalog.providers
      .find(provider => provider.id === 'opencode-go')
      ?.connections.find(candidate => candidate.id === 'opencode-go');
    const binding = projections.runtimeBindings.bindings.find(
      candidate => candidate.provider_connection_definition_id === 'opencode-go'
    );
    expect(connection?.models.map(model => model.id)).toContain('glm-5.3');
    // 没有显式 binding，运行时走默认 openai_compatible_chat。
    expect(binding?.model_route_bindings?.map(model => model.model_id)).not.toContain('glm-5.3');

    for (const provider of [
      { api: 'https://opencode.ai/inference/go/anthropic/v1' },
      { api: 'https://opencode.ai/inference/go/openai/v1', npm: '@ai-sdk/openai' },
      { api: 'https://opencode.ai/inference/go/openai/v1', shape: 'responses' },
    ]) {
      source['opencode-go'].models['glm-5.3'].provider = provider;
      expect(() => generateProviderCatalog(source, generation)).toThrow(
        /provider 覆盖缺少已审查 route: glm-5.3/
      );
    }
  });

  it('声明生图 route 的 connection 把输出图片的模型单列为 image_models，并写进运行绑定', () => {
    const source = makeSource();
    const imageModalities = { input: ['text', 'image'], output: ['text', 'image'] };
    source.google.models['gemini-image-test'] = sourceModel('gemini-image-test', {
      name: 'Nano Banana Test',
      tool_call: false,
      modalities: imageModalities,
      release_date: '2026-11-01',
    });
    source.google.models['gemini-image-old'] = sourceModel('gemini-image-old', {
      modalities: imageModalities,
      status: 'deprecated',
    });
    // 同样输出图片的 Deep Research 不在 Gemini 生图入口内，留在对话模型里。
    source.google.models['deep-research-test'] = sourceModel('deep-research-test', {
      modalities: imageModalities,
    });
    source.xai.models['grok-imagine-test'] = sourceModel('grok-imagine-test', {
      tool_call: false,
      modalities: { input: ['text', 'image'], output: ['image'] },
      limit: { context: 16_000, output: 0 },
      status: 'beta',
    });
    // 没有声明生图 route 的聚合平台不改变原规则。
    source.openrouter.models['openrouter-gemini-image'] = sourceModel('openrouter-gemini-image', {
      modalities: imageModalities,
    });

    const projections = generateProviderCatalog(source, generation);
    const connections = projections.publicCatalog.providers.flatMap(provider => provider.connections);
    const find = (id: string) => connections.find(connection => connection.id === id);
    const bindingOf = (id: string) => projections.runtimeBindings.bindings.find(
      binding => binding.provider_connection_definition_id === id
    );

    expect(find('google')?.image_models).toEqual([
      { id: 'gemini-image-test', display_name: 'Nano Banana Test', release_status: 'active', release_date: '2026-11-01' },
    ]);
    expect(find('google')?.models.map(model => model.id)).toEqual(['deep-research-test', 'gemini-test']);
    expect(find('xai')?.image_models).toEqual([
      { id: 'grok-imagine-test', display_name: 'grok-imagine-test', release_status: 'preview' },
    ]);
    expect(find('openai-api')?.image_models?.map(model => model.id)).toEqual(['gpt-image']);
    expect(find('openai-api')?.models.map(model => model.id)).toEqual(['gpt-test']);
    expect(find('openrouter')?.image_models).toBeUndefined();
    expect(find('openrouter')?.models.map(model => model.id)).toContain('openrouter-gemini-image');
    // 不声明生图 route 的 connection 没有生图模型，也不产生空列表。
    expect(find('deepseek')).not.toHaveProperty('image_models');

    expect(bindingOf('google')?.image_generation_route_profile_id).toBe('google_image_generation');
    expect(bindingOf('xai')?.image_generation_route_profile_id).toBe('xai_image_generation');
    expect(bindingOf('openai-api')?.image_generation_route_profile_id).toBe('openai_image_generation');
    expect(bindingOf('deepseek')).not.toHaveProperty('image_generation_route_profile_id');
  });

  it('对话目录按上游用途分类只收能文字对话的模型，输出语音本身不是排除理由', () => {
    const source = makeSource();
    const voiceModalities = { input: ['text', 'image', 'audio'], output: ['text', 'audio'] };
    source.google.models['gemini-live-test'] = sourceModel('gemini-live-test', {
      type: 'realtime',
      modalities: voiceModalities,
    });
    source.google.models['gemini-embedding-test'] = sourceModel('gemini-embedding-test', {
      type: 'embedding',
      tool_call: false,
    });
    // Lyria 没有上游 type，靠 Google policy 的显式排除。
    source.google.models['lyria-3-pro-preview'] = sourceModel('lyria-3-pro-preview', {
      tool_call: false,
      modalities: { input: ['text', 'image'], output: ['text', 'audio'] },
    });
    source.alibaba.models['qwen-omni-test'] = sourceModel('qwen-omni-test', { modalities: voiceModalities });
    source.alibaba.models['qwen-asr-test'] = sourceModel('qwen-asr-test', {
      type: 'transcription',
      tool_call: false,
    });
    source.openrouter.models['openrouter-audio-chat'] = sourceModel('openrouter-audio-chat', {
      type: 'chat',
      modalities: voiceModalities,
    });
    source.openrouter.models['openrouter-image-chat'] = sourceModel('openrouter-image-chat', {
      type: 'image',
      modalities: { input: ['text', 'image'], output: ['text', 'image'] },
    });
    // 上游以后新增的用途类型默认不进对话目录。
    source.openrouter.models['openrouter-future-type'] = sourceModel('openrouter-future-type', {
      type: 'music',
    });

    const connections = generateProviderCatalog(source, generation).publicCatalog.providers.flatMap(
      provider => provider.connections
    );
    const modelIds = (id: string) =>
      connections.find(connection => connection.id === id)?.models.map(model => model.id) ?? [];

    expect(modelIds('google')).toEqual(['gemini-test']);
    expect(modelIds('alibaba')).toEqual(expect.arrayContaining(['qwen-omni-test']));
    expect(modelIds('alibaba')).not.toContain('qwen-asr-test');
    expect(modelIds('openrouter')).toEqual(
      expect.arrayContaining(['openrouter-audio-chat', 'openrouter-image-chat'])
    );
    expect(modelIds('openrouter')).not.toContain('openrouter-future-type');
  });

  it('绑定模型被上游弃用时仍要求人工移除过期 policy', () => {
    const source = makeSource();
    source['opencode-go'].models['qwen3.8-max'].status = 'deprecated';

    expect(() => generateProviderCatalog(source, generation)).toThrow(
      /模型 route 未进入公开目录: qwen3.8-max/
    );
  });

  it('严格拒绝被消费的容量关键字段缺失', () => {
    expect(() =>
      ModelsDevSourceSchema.parse({
        openai: sourceProvider('openai', {
          broken: { id: 'broken', name: 'broken', limit: { context: 100 } },
        }),
      })
    ).toThrow();
  });

  it('拒绝已准入 Provider 的非法 API URL 观察值', () => {
    const source = makeSource();
    const invalid = ModelsDevSourceSchema.parse({
      ...source,
      deepseek: { ...source.deepseek, api: '{region}.deepseek.example' },
    });
    expect(() => generateProviderCatalog(invalid, generation)).toThrow(/API URL 非法/);
  });
});
