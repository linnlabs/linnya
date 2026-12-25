import type { CustomCapabilityValidatedField } from '../definitions/customCapabilityRegistration';

/** 提交给 Host 的字段名到表单字段的对应；表单里不存在对应输入框的字段不在这里。 */
const ISSUE_PATH_TO_FIELD: Readonly<Record<string, CustomCapabilityValidatedField>> = {
  // 分组名由地址推出，它缺失说明地址不可用；表单里没有分组输入框。
  provider_name: 'baseUrl',
  base_url: 'baseUrl',
  api_key: 'credentialSecret',
  endpoint_model_id: 'modelId',
  image_sizes: 'imageSizes',
};

/**
 * 把请求校验的失败项分到表单字段上，让错误显示在出错的输入框下方。
 *
 * 不用校验器自带的错误文字：它们是英文默认值或写死的中文，不走本地化；这里只取“哪个字段错了”。
 * 认不出字段的失败项（例如请求结构本身不对）算作整表单失败，由调用方显示一条通用提示。
 */
export function resolveCustomCapabilityIssueFields(
  issues: readonly { readonly path: readonly PropertyKey[] }[]
): { readonly fields: readonly CustomCapabilityValidatedField[]; readonly hasUnmapped: boolean } {
  const fields = new Set<CustomCapabilityValidatedField>();
  let hasUnmapped = false;
  for (const issue of issues) {
    const head = issue.path[0];
    const field = typeof head === 'string' ? ISSUE_PATH_TO_FIELD[head] : undefined;
    if (field) fields.add(field);
    else hasUnmapped = true;
  }
  return { fields: [...fields], hasUnmapped };
}
