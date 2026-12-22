import { UserFacingMessageSchema, type OperationResult } from '@app/schemas';
import { z, type ZodType } from 'zod';

export function createIpcClient(
  invoke: (channel: string, ...args: unknown[]) => unknown = (channel, data) => {
    const pending = window.electronAPI?.invoke(channel, data);
    if (!pending) throw new Error('Electron IPC 当前不可用。');
    return pending;
  },
) {
  return function endpoint<Args extends unknown[], Result>(
    channel: string,
    decode: (value: unknown) => Result,
  ): (...args: Args) => Promise<Result> {
    return async (...args) => decode(await invoke(channel, ...args));
  };
}

const operationFailure = z.looseObject({
  success: z.literal(false),
  error: z.string(),
  code: z.string().optional(),
  userMessage: UserFacingMessageSchema.optional(),
});

export function createPreloadOperationClient(owner: string, namespace: string) {
  // Workspace 和块历史的白名单是 preload 暴露的方法，保留原调用绑定和失败回执。
  const request = createIpcClient((channel, ...args) => {
    const api = window.electronAPI;
    if (!api) throw new Error(`[${owner}] window.electronAPI is not available`);
    const method: unknown = Reflect.get(api, channel);
    if (typeof method !== 'function') {
      throw new Error(`IPC channel "${channel}" is not a function on electronAPI.`);
    }
    const result: unknown = Reflect.apply(method, api, args);
    return result;
  });

  return function operation<Args extends unknown[], Data>(method: string, data: ZodType<Data>) {
    const channel = `${namespace}:${method}`;
    const envelope = z.discriminatedUnion('success', [
      z.looseObject({ success: z.literal(true), data }),
      operationFailure,
    ]);
    const run = request<Args, OperationResult<Data>>(channel, envelope.parse);
    return async (...args: Args): Promise<OperationResult<Data>> => {
      try {
        return await run(...args);
      } catch (error) {
        console.error(`[${owner}] IPC call to "${channel}" failed:`, error);
        return {
          success: false,
          error: error instanceof Error ? error.message : `Unknown IPC error on channel ${channel}`,
        };
      }
    };
  };
}
