import { matchesRegistrationEndpoint } from '../../model-onboarding';
import type { InferenceEndpointView } from 'src/domains/model-catalog';

import type { CustomApiRuntimeBinding } from '../definitions/customApiRuntimeBinding';

/** 只复用同一自定义格式、规范化 URL、认证方式且凭据可用的内部 endpoint。 */
export function findReusableCustomApiEndpoint(
  endpoints: readonly InferenceEndpointView[],
  binding: CustomApiRuntimeBinding,
  baseUrl: string
): InferenceEndpointView | undefined {
  const connection = { ...binding, base_url: baseUrl };
  const matches = endpoints.filter(
    endpoint =>
      matchesRegistrationEndpoint(endpoint, connection) && endpoint.credential_status !== 'missing'
  );
  // 相同地址可能属于不同账号；不能按数组顺序替用户挑一个密钥。
  return matches.length === 1 ? matches[0] : undefined;
}
