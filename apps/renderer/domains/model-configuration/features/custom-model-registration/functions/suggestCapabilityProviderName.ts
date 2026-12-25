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

const KIND_SEPARATOR = ' · ';

/**
 * 添加图片、嵌入等模型时自动取供应商分组名，不让用户多填一项。
 *
 * 分组就是一条连接：接口格式和地址都相同的并入已有分组，不管那个分组叫什么；其余另起名字，
 * 否则 Host 会拒绝（格式不同），或让两个服务共用一处地址修改（地址不同）。
 * 名字里总带模型种类，把主机名本身留给对话模型：同一家服务先加嵌入、再加对话时，
 * 对话表单按主机名建议的分组名才不会撞上。
 */
export function suggestCapabilityProviderName(input: {
  readonly baseUrl: string;
  readonly apiFormat: CustomCapabilityApiFormat;
  readonly kindLabel: string;
  readonly groups: readonly ExistingProviderGroup[];
}): string {
  const baseUrl = normalizeCustomCapabilityBaseUrl(input.apiFormat, input.baseUrl);
  if (!baseUrl) return '';
  const sameService = input.groups.find(
    group => group.capability_api_format === input.apiFormat && group.base_url === baseUrl
  );
  if (sameService) return sameService.provider_name;

  const taken = new Set(input.groups.map(group => group.provider_name));
  const preferred = [extractDefaultProviderNameFromBaseUrl(baseUrl), input.kindLabel].join(
    KIND_SEPARATOR
  );
  let name = preferred;
  for (let index = 2; taken.has(name); index += 1) name = `${preferred} ${index}`;
  return name;
}

/**
 * 列表里显示的来源名。自动起的名字在主机名后面补了种类和编号，那只是为了区分分组，
 * 对用户没有信息（而且固定为添加时的界面语言），这里只留主机名；用户自己起的名字原样显示。
 */
export function describeCapabilityProvider(group: ExistingProviderGroup): string {
  if (!group.base_url) return group.provider_name;
  const host = extractDefaultProviderNameFromBaseUrl(group.base_url);
  return group.provider_name.startsWith(`${host}${KIND_SEPARATOR}`) ? host : group.provider_name;
}
