import path from 'node:path';
import { z } from 'zod';
import type { DesktopHiddenWorkerInvocation, DesktopHiddenWorkerHostPort, DesktopHiddenWorkerDescriptor } from '../definitions/desktopHiddenWorkerHostPort';
import { isRecord } from '@linnya/foundation';
import type { AppServerRpcPeer, AppServerRpcHandler, AppServerRpcHandlerRegistry } from '../../app-server-rpc';
import type { DesktopCapabilityMailboxRpcClientPort } from '../shared/mailbox-rpc/definitions/desktopCapabilityMailboxRpc';
import { createDesktopCapabilityMailboxRpcHandler } from '../shared/mailbox-rpc/orchestration/createDesktopCapabilityMailboxRpcHandler';

export const DESKTOP_HIDDEN_WORKER_REGISTER_RPC_METHOD =
  'desktop.hidden_worker.register' as const;
export const DESKTOP_HIDDEN_WORKER_UNREGISTER_RPC_METHOD =
  'desktop.hidden_worker.unregister' as const;
export const DESKTOP_HIDDEN_WORKER_ENSURE_READY_RPC_METHOD =
  'desktop.hidden_worker.ensure_ready' as const;
export const DESKTOP_HIDDEN_WORKER_TOUCH_RPC_METHOD =
  'desktop.hidden_worker.touch' as const;
export const DESKTOP_HIDDEN_WORKER_INVOKE_RPC_METHOD =
  'desktop.hidden_worker.invoke' as const;
export const DESKTOP_HIDDEN_WORKER_INVALIDATE_RPC_METHOD =
  'desktop.hidden_worker.invalidate' as const;

export const DESKTOP_HIDDEN_WORKER_READY_MAILBOX_CHANNEL =
  'desktop.hidden_worker.ready_payload' as const;
export const DESKTOP_HIDDEN_WORKER_INVOKE_MAILBOX_CHANNEL =
  'desktop.hidden_worker.invocation' as const;

const NonEmptyStringSchema = z.string().trim().min(1);
const AbsolutePathSchema = NonEmptyStringSchema.refine(value => path.isAbsolute(value), {
  message: '必须是绝对路径',
});
const PositiveIntegerSchema = z.number().int().positive();

export const HiddenWorkerDescriptorRpcSchema = z.object({
  id: NonEmptyStringSchema,
  requestChannel: NonEmptyStringSchema,
  responseChannel: NonEmptyStringSchema,
  readyChannel: NonEmptyStringSchema,
  workerHtmlPath: AbsolutePathSchema,
  preloadPath: AbsolutePathSchema,
  partition: NonEmptyStringSchema.optional(),
  renderingMode: z.enum(['background', 'offscreen']).optional(),
  htmlCanvas: z.boolean().optional(),
  renderViewport: z.object({
    channel: NonEmptyStringSchema,
    maxWidth: PositiveIntegerSchema,
    maxHeight: PositiveIntegerSchema,
    maxPixels: PositiveIntegerSchema,
  }).strict().optional(),
  cancelChannel: NonEmptyStringSchema.optional(),
  idleTimeoutMs: PositiveIntegerSchema.optional(),
  readyTimeoutMs: PositiveIntegerSchema.optional(),
  requestTimeoutMs: PositiveIntegerSchema.optional(),
  maxConsecutiveTimeouts: PositiveIntegerSchema.optional(),
}).strict();

export const HiddenWorkerRegisterRpcSchema = z.object({
  descriptor: HiddenWorkerDescriptorRpcSchema,
  replace: z.boolean(),
}).strict();

export const HiddenWorkerIdRpcSchema = z.object({
  workerId: NonEmptyStringSchema,
}).strict();

export const HiddenWorkerInvalidateRpcSchema = z.object({
  workerId: NonEmptyStringSchema,
  reason: NonEmptyStringSchema,
}).strict();

export const HiddenWorkerVoidRpcSchema = z.null();
export const HiddenWorkerBooleanRpcSchema = z.boolean();

export function parseHiddenWorkerInvocationRpc(
  value: unknown,
): DesktopHiddenWorkerInvocation {
  if (!isRecord(value)) throw new Error('Hidden worker invocation 必须是对象');
  const keys = Object.keys(value);
  if (!keys.includes('payload')
    || keys.some(key => key !== 'requestId' && key !== 'payload' && key !== 'cancelPayload')) {
    throw new Error('Hidden worker invocation 字段不合法');
  }
  const requestId = NonEmptyStringSchema.parse(value.requestId);
  return {
    requestId,
    payload: value.payload,
    ...(Object.prototype.hasOwnProperty.call(value, 'cancelPayload')
      ? { cancelPayload: value.cancelPayload }
      : {}),
  };
}

export function createDesktopHiddenWorkerHostRpcClient(input: {
  readonly rpc: Pick<AppServerRpcPeer, 'request'>;
  readonly mailbox: DesktopCapabilityMailboxRpcClientPort;
  readonly onAsyncFailure: (error: Error) => void;
}): DesktopHiddenWorkerHostPort {
  const publish = (method: string, payload: Record<string, string>): void => {
    void input.rpc.request(method, payload)
      .then(HiddenWorkerVoidRpcSchema.parse)
      .catch((error: unknown) => input.onAsyncFailure(toError(error)));
  };
  const port: DesktopHiddenWorkerHostPort = {
    async registerHiddenWorker(descriptor, options = {}) {
      const response = await input.rpc.request(DESKTOP_HIDDEN_WORKER_REGISTER_RPC_METHOD, {
        descriptor: HiddenWorkerDescriptorRpcSchema.parse(descriptor),
        replace: options.replace === true,
      });
      HiddenWorkerVoidRpcSchema.parse(response);
    },
    async unregisterHiddenWorker(workerId) {
      const response = await input.rpc.request(
        DESKTOP_HIDDEN_WORKER_UNREGISTER_RPC_METHOD,
        { workerId },
      );
      return HiddenWorkerBooleanRpcSchema.parse(response);
    },
    ensureHiddenWorkerReady(workerId) {
      return input.mailbox.invoke(
        DESKTOP_HIDDEN_WORKER_ENSURE_READY_RPC_METHOD,
        DESKTOP_HIDDEN_WORKER_READY_MAILBOX_CHANNEL,
        [workerId],
      );
    },
    touchHiddenWorker(workerId) {
      publish(DESKTOP_HIDDEN_WORKER_TOUCH_RPC_METHOD, { workerId });
    },
    invokeHiddenWorker(workerId, invocation, options = {}) {
      return input.mailbox.invoke(
        DESKTOP_HIDDEN_WORKER_INVOKE_RPC_METHOD,
        DESKTOP_HIDDEN_WORKER_INVOKE_MAILBOX_CHANNEL,
        [workerId, invocation],
        options.signal ? { signal: options.signal } : undefined,
      );
    },
    invalidateHiddenWorker(workerId, reason) {
      publish(DESKTOP_HIDDEN_WORKER_INVALIDATE_RPC_METHOD, { workerId, reason });
    },
  };
  return Object.freeze(port);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

export function createDesktopHiddenWorkerHostRpcHandlers(input: {
  readonly port: DesktopHiddenWorkerHostPort;
  readonly mailboxRoot: string;
  readonly assertDescriptorAllowed: (descriptor: DesktopHiddenWorkerDescriptor) => void;
}): AppServerRpcHandlerRegistry {
  const ensureReady = createDesktopCapabilityMailboxRpcHandler({
    mailboxRoot: input.mailboxRoot,
    channel: DESKTOP_HIDDEN_WORKER_READY_MAILBOX_CHANNEL,
    invoke: async args => {
      const workerId = readWorkerIdArg(args);
      return await input.port.ensureHiddenWorkerReady(workerId);
    },
  });
  const invoke = createDesktopCapabilityMailboxRpcHandler({
    mailboxRoot: input.mailboxRoot,
    channel: DESKTOP_HIDDEN_WORKER_INVOKE_MAILBOX_CHANNEL,
    invoke: async (args, context) => {
      if (args.length !== 2) throw new Error('Hidden worker invocation 参数数量不合法');
      const workerId = HiddenWorkerIdRpcSchema.parse({ workerId: args[0] }).workerId;
      const invocation = parseHiddenWorkerInvocationRpc(args[1]);
      return await input.port.invokeHiddenWorker(
        workerId,
        invocation,
        { signal: context.signal },
      );
    },
  });

  return new Map<string, AppServerRpcHandler>([
    [DESKTOP_HIDDEN_WORKER_REGISTER_RPC_METHOD, async payload => {
      const request = HiddenWorkerRegisterRpcSchema.parse(payload);
      input.assertDescriptorAllowed(request.descriptor);
      await input.port.registerHiddenWorker(
        request.descriptor,
        request.replace ? { replace: true } : undefined,
      );
      return null;
    }],
    [DESKTOP_HIDDEN_WORKER_UNREGISTER_RPC_METHOD, async payload => {
      const request = HiddenWorkerIdRpcSchema.parse(payload);
      return await input.port.unregisterHiddenWorker(request.workerId);
    }],
    [DESKTOP_HIDDEN_WORKER_ENSURE_READY_RPC_METHOD, ensureReady],
    [DESKTOP_HIDDEN_WORKER_TOUCH_RPC_METHOD, payload => {
      const request = HiddenWorkerIdRpcSchema.parse(payload);
      input.port.touchHiddenWorker(request.workerId);
      return null;
    }],
    [DESKTOP_HIDDEN_WORKER_INVOKE_RPC_METHOD, invoke],
    [DESKTOP_HIDDEN_WORKER_INVALIDATE_RPC_METHOD, payload => {
      const request = HiddenWorkerInvalidateRpcSchema.parse(payload);
      input.port.invalidateHiddenWorker(request.workerId, request.reason);
      return null;
    }],
  ]);
}

function readWorkerIdArg(args: readonly unknown[]): string {
  if (args.length !== 1) throw new Error('Hidden worker ready 参数数量不合法');
  return HiddenWorkerIdRpcSchema.parse({ workerId: args[0] }).workerId;
}
