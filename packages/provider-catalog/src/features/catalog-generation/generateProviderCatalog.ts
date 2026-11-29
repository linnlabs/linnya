import type {
  ProviderCatalogGeneration,
  ProviderCatalogSnapshot,
  ProviderConnectionDefinition,
  ProviderDefinition,
} from '../../definitions/providerCatalog';
import type {
  ProviderRuntimeBinding,
  ProviderRuntimeBindingSnapshot,
} from '../../definitions/providerRuntimeBinding';
import type { ModelsDevSource } from '../catalog-admission/definitions/modelsDevSource';
import {
  projectModelsDevProviderImageModels,
  projectModelsDevProviderModels,
  readModelsDevProvider,
} from '../catalog-admission';
import type { ProviderAdmissionPolicy } from '../catalog-admission/definitions/providerAdmissionPolicy';
import { PROVIDER_ADMISSION_POLICIES } from '../catalog-admission/registry/providerAdmissionPolicies';

export const PROVIDER_CATALOG_POLICY_VERSION = 20;
export const MODELS_DEV_SOURCE_URL = 'https://models.dev/api.json';

export interface GeneratedProviderCatalogProjections {
  readonly publicCatalog: ProviderCatalogSnapshot;
  readonly runtimeBindings: ProviderRuntimeBindingSnapshot;
}

interface MutableProviderProjection {
  readonly id: string;
  readonly display_name: string;
  readonly connections: ProviderConnectionDefinition[];
}

function projectBundledModels(source: ModelsDevSource, policy: ProviderAdmissionPolicy) {
  if (policy.source_provider_id && policy.bundled_models) {
    throw new Error(
      `Provider 不得同时声明 models.dev 与内置模型来源: ${policy.provider_definition_id}`
    );
  }
  if (policy.bundled_models) {
    return [...policy.bundled_models].sort(
      (left, right) =>
        left.display_name.localeCompare(right.display_name) || left.id.localeCompare(right.id)
    );
  }
  const sourceProviderId = policy.source_provider_id;
  if (!sourceProviderId) return [];
  const sourceProvider = readModelsDevProvider(source[sourceProviderId], sourceProviderId);
  return projectModelsDevProviderModels(sourceProvider, policy);
}

export function generateProviderCatalog(
  source: ModelsDevSource,
  generation: ProviderCatalogGeneration
): GeneratedProviderCatalogProjections {
  const connectionIds = new Set<string>();
  const providersById = new Map<string, MutableProviderProjection>();
  const bindings: ProviderRuntimeBinding[] = [];

  for (const policy of PROVIDER_ADMISSION_POLICIES) {
    const connectionDefinitionId =
      policy.provider_connection_definition_id ?? policy.provider_definition_id;
    if (connectionIds.has(connectionDefinitionId)) {
      throw new Error(
        `Provider admission policy 存在重复 connection ID: ${connectionDefinitionId}`
      );
    }
    connectionIds.add(connectionDefinitionId);

    const existingProvider = providersById.get(policy.provider_definition_id);
    if (existingProvider && existingProvider.display_name !== policy.display_name) {
      throw new Error(`同一 Provider 品牌存在冲突显示名: ${policy.provider_definition_id}`);
    }
    const provider =
      existingProvider ??
      ({
        id: policy.provider_definition_id,
        display_name: policy.display_name,
        connections: [],
      } satisfies MutableProviderProjection);
    if (!existingProvider) {
      providersById.set(policy.provider_definition_id, provider);
    }

    const models = projectBundledModels(source, policy);
    if (policy.model_discovery === 'bundled' && models.length === 0) {
      throw new Error(`bundled Provider 缺少模型来源: ${policy.provider_definition_id}`);
    }
    if (policy.model_discovery !== 'bundled' && models.length !== 0) {
      throw new Error(`动态发现 Provider 不得声明内置模型: ${policy.provider_definition_id}`);
    }
    if (policy.runtime_binding?.model_route_bindings) {
      const admittedModelIds = new Set(models.map(model => model.id));
      const boundModelIds = new Set<string>();
      const supportedProfileIds = new Set(policy.runtime_binding.supported_route_profile_ids);
      for (const modelBinding of policy.runtime_binding.model_route_bindings) {
        if (!admittedModelIds.has(modelBinding.model_id)) {
          throw new Error(
            `Provider ${policy.provider_definition_id} 的模型 route 未进入公开目录: ${modelBinding.model_id}`
          );
        }
        if (boundModelIds.has(modelBinding.model_id)) {
          throw new Error(
            `Provider ${policy.provider_definition_id} 包含重复模型 route: ${modelBinding.model_id}`
          );
        }
        if (!supportedProfileIds.has(modelBinding.route_profile_id)) {
          throw new Error(
            `Provider ${policy.provider_definition_id} 的模型 route 未声明支持: ${modelBinding.route_profile_id}`
          );
        }
        boundModelIds.add(modelBinding.model_id);
      }
    }

    if (policy.image_generation && (!policy.runtime_binding || !policy.source_provider_id)) {
      // 生图模型名单只来自 models.dev，调用沿用 connection 的 Key 与 base URL，两者缺一不可。
      throw new Error(
        `Provider ${policy.provider_definition_id} 声明生图 route 但缺少 models.dev 来源或 runtime binding`
      );
    }
    const imageModels = policy.image_generation && policy.source_provider_id
      ? projectModelsDevProviderImageModels(
          readModelsDevProvider(source[policy.source_provider_id], policy.source_provider_id),
          policy
        )
      : [];

    provider.connections.push({
      id: connectionDefinitionId,
      display_name: policy.connection_display_name ?? policy.display_name,
      ...(policy.connection_description ? { description: policy.connection_description } : {}),
      ...(policy.connection_badge ? { badge: policy.connection_badge } : {}),
      ...(policy.setup_help_url ? { setup_help_url: policy.setup_help_url } : {}),
      kind: policy.kind,
      release_status: policy.release_status,
      setup_fields: [...policy.setup_fields],
      model_discovery: policy.model_discovery,
      models,
      ...(imageModels.length > 0 ? { image_models: imageModels } : {}),
    });

    if (policy.runtime_binding) {
      const sourceProvider = policy.source_provider_id
        ? readModelsDevProvider(source[policy.source_provider_id], policy.source_provider_id)
        : undefined;
      const sourceCatalogObservation = sourceProvider
        ? {
            package_name: sourceProvider.npm,
            ...(sourceProvider.api ? { api_url: sourceProvider.api } : {}),
          }
        : policy.source_catalog_observation;
      if (!sourceCatalogObservation) {
        throw new Error(`runtime binding 缺少来源观察值: ${policy.provider_definition_id}`);
      }
      bindings.push({
        provider_definition_id: policy.provider_definition_id,
        provider_connection_definition_id: connectionDefinitionId,
        ...policy.runtime_binding,
        ...(policy.image_generation
          ? { image_generation_route_profile_id: policy.image_generation.route_profile_id }
          : {}),
        source_catalog_observation: sourceCatalogObservation,
      });
    }
  }

  return {
    publicCatalog: {
      schema_version: 2,
      generation,
      providers: [...providersById.values()] satisfies ProviderDefinition[],
    },
    runtimeBindings: {
      schema_version: 2,
      generation_id: generation.id,
      source_sha256: generation.source_sha256,
      bindings,
    },
  };
}
