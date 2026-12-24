import type {
  ModelPickerSnapshot,
  ModelPickerUnadmittedModel,
} from '@app/schemas/model-picker';
import {
  CUSTOM_CAPABILITY_API_FORMATS,
  type CustomCapabilityApiFormat,
  type CustomCapabilityModelKind,
} from '@app/schemas/custom-api-onboarding';
import {
  describeCapabilityProvider,
  type CustomApiProviderConnection,
} from '../features/custom-model-registration';
import { resolveModelProviderSourceName } from '../features/model-picker';
import { resolveCapabilityModelKind } from './resolveCapabilityModelKind';

export interface AddedCapabilityModel {
  readonly modelId: string;
  readonly displayName: string;
  readonly sourceName: string;
  readonly runtimeAvailable: boolean;
  /** 自定义 API 分组的连接；正式供应商的模型没有，它的地址和密钥在“对话模型”里管理。 */
  readonly connection: CustomApiProviderConnection | null;
}

/** 已连接的供应商还能提供、但尚未添加的模型（目前只有图片生成）。 */
export interface AvailableProviderModel {
  readonly configuredProviderId: string;
  readonly providerModelId: string;
  readonly displayName: string;
  readonly sourceName: string;
  readonly credentialAvailable: boolean;
}

export interface CapabilityModelProjection {
  readonly added: readonly AddedCapabilityModel[];
  readonly available: readonly AvailableProviderModel[];
  /** 模型已删完、连接和密钥仍在的分组，必须留下删除入口。 */
  readonly emptyConnections: readonly CustomApiProviderConnection[];
  readonly unadmitted: readonly ModelPickerUnadmittedModel[];
}

const EMPTY_PROJECTION: CapabilityModelProjection = {
  added: [],
  available: [],
  emptyConnections: [],
  unadmitted: [],
};

function kindOfFormat(
  format: CustomCapabilityApiFormat | undefined
): CustomCapabilityModelKind | undefined {
  return CUSTOM_CAPABILITY_API_FORMATS.find(item => item.id === format)?.kind;
}

/**
 * 从 Host 选择器快照取出某一类非对话模型。
 *
 * 分组里可能混有别的种类，按模型能力归页；停用条目没有能力信息，只能按分组的接口格式归页。
 */
export function projectCapabilityModels(
  snapshot: ModelPickerSnapshot | null,
  kind: CustomCapabilityModelKind
): CapabilityModelProjection {
  if (!snapshot) return EMPTY_PROJECTION;
  const added: AddedCapabilityModel[] = [];
  const available: AvailableProviderModel[] = [];
  const emptyConnections: CustomApiProviderConnection[] = [];
  const unadmitted: ModelPickerUnadmittedModel[] = [];

  for (const provider of snapshot.providers) {
    const sourceName = resolveModelProviderSourceName(provider, snapshot.providers);
    for (const model of provider.models) {
      if (resolveCapabilityModelKind(model) !== kind) continue;
      if (model.materialized) {
        added.push({
          modelId: model.model_config_id,
          displayName: model.display_name,
          sourceName,
          runtimeAvailable: model.runtime_available,
          connection: null,
        });
        continue;
      }
      available.push({
        configuredProviderId: provider.configured_provider_id,
        providerModelId: model.provider_model_id,
        displayName: model.display_name,
        sourceName,
        credentialAvailable: provider.credential_available,
      });
    }
  }

  for (const group of snapshot.custom_providers ?? []) {
    const connection: CustomApiProviderConnection = {
      providerName: group.provider_name,
      modelIds: group.models.map(model => model.model_config_id),
      ...(group.api_format ? { apiFormat: group.api_format } : {}),
      ...(group.capability_api_format ? { capabilityApiFormat: group.capability_api_format } : {}),
      ...(group.base_url ? { baseUrl: group.base_url } : {}),
    };
    for (const model of group.models) {
      if (resolveCapabilityModelKind(model) !== kind) continue;
      added.push({
        modelId: model.model_config_id,
        displayName: model.display_name,
        sourceName: describeCapabilityProvider(group),
        runtimeAvailable: model.runtime_available,
        connection,
      });
    }
    if (kindOfFormat(group.capability_api_format) !== kind) continue;
    unadmitted.push(...group.unadmitted_models);
    if (group.models.length === 0 && group.unadmitted_models.length === 0) {
      emptyConnections.push(connection);
    }
  }

  return { added, available, emptyConnections, unadmitted };
}

/** “已添加”里是否有东西可列；停用条目和空连接也算，它们只能在这里删除。 */
export function hasCapabilityModelEntries(models: CapabilityModelProjection): boolean {
  return (
    models.added.length > 0 || models.emptyConnections.length > 0 || models.unadmitted.length > 0
  );
}
