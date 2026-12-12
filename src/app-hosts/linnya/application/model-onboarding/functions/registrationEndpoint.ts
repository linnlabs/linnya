import type { InferenceEndpointSelection, InferenceEndpointView } from 'src/domains/model-catalog';
import type { EndpointBinding, EndpointRegistration } from '../definitions/modelRegistration';

/** 同地址不代表同一个连接。先匹配协议和命名空间，再由各入口判断账号、凭据与候选唯一性。 */
export function matchesRegistrationEndpoint(
  endpoint: InferenceEndpointView,
  binding: EndpointBinding
): boolean {
  return (
    endpoint.route_profile_id === binding.route_profile_id &&
    (endpoint.endpoint_id === binding.endpoint_id ||
      endpoint.endpoint_id.startsWith(`${binding.endpoint_id}:`)) &&
    endpoint.base_url === binding.base_url &&
    endpoint.auth_profile === binding.auth_profile
  );
}

/** route 使用协议身份，目录引用资源 ID；已有连接沿用两者，不能按当前命名规则重造历史身份。 */
export function bindRegistrationEndpoint(input: EndpointRegistration): {
  endpointId: string;
  endpoint: InferenceEndpointSelection;
} {
  const { binding, endpointResourceId, reusableEndpoint, credentialSecret, credentialReference } =
    input;
  // 正式账号连接显式传递空 secret；本地免认证与自定义连接复用则不携带该字段。
  const secret = 'credentialSecret' in input ? { credential_secret: credentialSecret } : {};
  if (reusableEndpoint) {
    return {
      endpointId: reusableEndpoint.endpoint_id,
      endpoint: { kind: 'existing', inference_endpoint_id: reusableEndpoint.id, ...secret },
    };
  }
  const endpointId = `${binding.endpoint_id}:${endpointResourceId}`;
  return {
    endpointId,
    endpoint: {
      kind: 'create',
      endpoint: {
        id: endpointResourceId,
        route_profile_id: binding.route_profile_id,
        endpoint_id: endpointId,
        base_url: binding.base_url,
        auth_profile: binding.auth_profile,
        ...(credentialReference ? { credential_reference: credentialReference } : {}),
        ...secret,
      },
    },
  };
}
