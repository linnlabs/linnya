import type {
  ModelPickerConfiguredProvider,
  ModelPickerMaterializedModel,
} from '@app/schemas/model-picker';

export interface PickerBrandModel {
  readonly model: ModelPickerMaterializedModel;
  /** 菜单里显示的名称：同品牌内与其他连接重名时已带连接后缀。 */
  readonly displayName: string;
}

export interface PickerBrandModels {
  readonly displayName: string;
  readonly models: readonly PickerBrandModel[];
}

/** 各菜单自己决定列哪些模型（能力、显隐、当前模型）；分组与命名不由菜单决定。 */
export type PickerModelFilter = (
  model: ModelPickerMaterializedModel,
  connection: ModelPickerConfiguredProvider
) => boolean;
