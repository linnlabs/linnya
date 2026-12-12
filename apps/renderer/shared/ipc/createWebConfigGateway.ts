import { z, type ZodType } from 'zod';
import { createIpcClient } from './createIpcClient';

export type WebConfigGatewayResult<T> =
  | { readonly success: true; readonly data: T }
  | { readonly success: false; readonly error: string };

const failure = z.object({ success: z.literal(false), error: z.string() });

function decodeResult<T>(data: ZodType<T>, invalidMessage: string) {
  const schema = z.discriminatedUnion('success', [
    z.object({ success: z.literal(true), data }),
    failure,
  ]);
  return (value: unknown): WebConfigGatewayResult<T> => {
    const result = schema.safeParse(value);
    return result.success ? result.data : { success: false, error: invalidMessage };
  };
}

export function createWebConfigGateway<Config, View, Connection>(
  channel: 'web-search-config' | 'web-read-config',
  view: ZodType<View>,
  connection: ZodType<Connection>,
  invalidConfigMessage: string,
) {
  const request = createIpcClient();
  const decodeConfig = decodeResult(view, invalidConfigMessage);
  return {
    get: request<[], WebConfigGatewayResult<View>>(`${channel}:get`, decodeConfig),
    set: request<[config: Config], WebConfigGatewayResult<View>>(`${channel}:set`, decodeConfig),
    testConnection: request<[config: Config], WebConfigGatewayResult<Connection>>(
      `${channel}:test-connection`,
      decodeResult(connection, '主进程返回了无效的连接测试响应。'),
    ),
  };
}
