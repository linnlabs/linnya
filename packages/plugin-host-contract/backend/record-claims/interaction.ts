import type { RecordClaimRevocationTarget } from '@app/schemas';

export interface RevocationRequest {
  event: object | null;
  target: RecordClaimRevocationTarget;
  signal: AbortSignal;
}

/** 每个 Host 持有独立实例。事件只在分发它的调用栈有效，派生的异步工作不能在 handler 返回后继续使用。 */
export function createRecordClaimInteraction(requests: {
  getStore(): RevocationRequest | undefined;
  run<T>(request: RevocationRequest, operation: () => T): T;
}) {
  return {
    async dispatch<T>(event: object, target: RecordClaimRevocationTarget, signal: AbortSignal, dispatch: () => Promise<T>) {
      const request: RevocationRequest = { event, target: { ...target }, signal };
      try { return await requests.run(request, dispatch); }
      finally { request.event = null; }
    },
    consume(event: unknown, target: RecordClaimRevocationTarget): boolean {
      const request = requests.getStore();
      if (!request?.event || request.event !== event || request.signal.aborted) return false;
      request.event = null;
      return request.target.projectId === target.projectId && request.target.id === target.id
        && request.target.expectedRevision === target.expectedRevision;
    },
  };
}
