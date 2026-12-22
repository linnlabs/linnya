import type { ModelPickerConfiguredProvider } from '@app/schemas/model-picker';

import type { PickerBrandModels, PickerModelFilter } from '../definitions/pickerBrandModels';

/**
 * 所有对话模型菜单共用的品牌分组与同名消歧规则。
 * 同一品牌可以同时配置 API 和订阅等多条连接，用户只认品牌和模型名，所以合并成一组；
 * 只有名称相同时才加连接后缀，否则选错连接会走另一种计费。
 * 重名按“这个菜单实际列出的模型”判断：另一条连接被隐藏后已无歧义，不再带后缀。
 */
export function groupPickerModelsByBrand(
  providers: readonly ModelPickerConfiguredProvider[],
  isListed: PickerModelFilter
): PickerBrandModels[] {
  const connectionsByBrand = new Map<string, ModelPickerConfiguredProvider[]>();
  for (const connection of providers) {
    const connections = connectionsByBrand.get(connection.provider_definition_id);
    if (connections) connections.push(connection);
    else connectionsByBrand.set(connection.provider_definition_id, [connection]);
  }

  return [...connectionsByBrand.values()].flatMap(connections => {
    const listed = connections.flatMap(connection =>
      connection.models.flatMap(model =>
        model.materialized && isListed(model, connection) ? [{ connection, model }] : []
      )
    );
    if (listed.length === 0) return [];

    const nameCounts = new Map<string, number>();
    for (const { model } of listed) {
      nameCounts.set(model.display_name, (nameCounts.get(model.display_name) ?? 0) + 1);
    }
    return [
      {
        displayName: connections[0].display_name,
        models: listed.map(({ connection, model }) => ({
          model,
          displayName:
            nameCounts.get(model.display_name) === 1
              ? model.display_name
              : `${model.display_name} · ${connection.connection_display_name}`,
        })),
      },
    ];
  });
}
