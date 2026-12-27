import {
  DataEntryRequestSchema, DataEntryResultSchema, type DataEntryResult, type DataEntryRequest,
} from '@app/schemas';
import { acquireBackendPluginCliInvocation } from '../../../plugin-registry/pluginCliInvocationRuntime';
import { withPluginRecordActor } from '../../semantic-records/orchestration/pluginRecordActor';
import type { PluginCliInvocationDependencies } from '../definitions/pluginCliInvocation';

export interface DataEntryScope {
  readonly projectId: string;
  readonly scheduled?: { readonly taskId: string; readonly runId: string };
  readonly signal: AbortSignal;
}

export type RecordDelivery = (
  runId: string | undefined, request: DataEntryRequest, receive: () => DataEntryResult,
) => DataEntryResult;

export function createDataEntryReceiver(
  dependencies: Pick<PluginCliInvocationDependencies, 'resolveCli' | 'internalDataContext'>,
  recordDelivery: RecordDelivery,
  reportFailure: (error: unknown, request: DataEntryRequest, scope: DataEntryScope) => void,
) {
  function receive(request: DataEntryRequest, scope: DataEntryScope): DataEntryResult {
    const registration = dependencies.resolveCli(request.pluginId);
    const receiver = registration?.cli.receiveBatch;
    const lease = registration && receiver && acquireBackendPluginCliInvocation(registration);
    if (!receiver || !lease) {
      return { status: 'rejected', code: 'receiver_unavailable', message: '数据接收方不可用，请检查插件是否启用。' };
    }
    try {
      const signal = AbortSignal.any([scope.signal, lease.signal]);
      signal.throwIfAborted();
      return withPluginRecordActor({ kind: 'automation' }, () =>
        DataEntryResultSchema.parse(receiver(request, {
          ...scope, signal, hostContext: dependencies.internalDataContext,
        })), request.action === 'commit');
    } finally {
      lease.release();
    }
  }

  return (input: unknown, scope: DataEntryScope): DataEntryResult => {
    const parsed = DataEntryRequestSchema.safeParse(input);
    if (!parsed.success) {
      return { status: 'rejected', code: 'invalid_request', message: '录入请求格式不正确，请检查操作、目标、规则、批次和数据行。' };
    }
    const request = parsed.data;
    const execute = () => receive(request, scope);
    // 查询旧批次不代表本次有写入，预览也不占用批次号。
    try {
      return request.action === 'commit'
        ? recordDelivery(scope.scheduled?.runId, request, execute) : execute();
    } catch (error) {
      // 不把接收方的内部异常或可能包含数据内容的错误原文返回给脚本。
      reportFailure(error, request, scope);
      return { status: 'unconfirmed' };
    }
  };
}
