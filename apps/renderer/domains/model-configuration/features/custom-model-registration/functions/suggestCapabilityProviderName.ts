import {
  extractDefaultProviderNameFromBaseUrl,
  normalizeCustomCapabilityBaseUrl,
  type CustomCapabilityApiFormat,
} from '@app/schemas/custom-api-onboarding';

export interface ExistingProviderGroup {
  readonly provider_name: string;
  readonly capability_api_format?: CustomCapabilityApiFormat;
  readonly base_url?: string;
}

/**
 * 添加图片、嵌入等模型时自动取供应商分组名，不让用户多填一项。
 *
 * 分组就是一条连接：同名分组只有接口格式和地址都相同才能并入，否则 Host 会拒绝（格式不同），
 * 或让两个服务共用一处地址修改（地址不同）。撞名时补上模型种类，仍撞名再编号。
 */
export function suggestCapabilityProviderName(input: {
  readonly baseUrl: string;
  readonly apiFormat: CustomCapabilityApiFormat;
  readonly kindLabel: string;
  readonly groups: readonly ExistingProviderGroup[];
}): string {
  const baseUrl = normalizeCustomCapabilityBaseUrl(input.apiFormat, input.baseUrl);
  if (!baseUrl) return '';
  const canUse = (name: string): boolean => {
    const group = input.groups.find(candidate => candidate.provider_name === name);
    return (
      !group ||
      (group.capability_api_format === input.apiFormat && group.base_url === baseUrl)
    );
  };
  const host = extractDefaultProviderNameFromBaseUrl(baseUrl);
  if (canUse(host)) return host;
  const withKind = `${host} · ${input.kindLabel}`;
  let name = withKind;
  for (let index = 2; !canUse(name); index += 1) name = `${withKind} ${index}`;
  return name;
}
