import type { RecordClaimRevocationTarget, RecordClaimRevocationTargets } from '@app/schemas';

export interface RevocationRequest {
  event: object | null;
  targets: Map<string, RecordClaimRevocationTarget>;
  signal: AbortSignal;
  onNoticeEnqueued?: (id: string) => void;
}

/** 事件只在 handler 生命周期内有效，每个获授权的记录最多消费一次。 */
export function createRecordClaimInteraction(requests: {
  getStore(): RevocationRequest | undefined;
  run<T>(request: RevocationRequest, operation: () => T): T;
}) {
  return {
    async dispatch<T>(event: object, targets: RecordClaimRevocationTargets, signal: AbortSignal,
      dispatch: () => Promise<T>, onNoticeEnqueued?: (id: string) => void) {
      const request: RevocationRequest = { event, signal, onNoticeEnqueued,
        targets: new Map(('projectId' in targets ? [targets] : targets).map(target => [target.id, { ...target }])),
      };
      try { return await requests.run(request, dispatch); }
      finally { request.event = null; }
    },
    consume(event: unknown, target: RecordClaimRevocationTarget): Pick<RevocationRequest, 'onNoticeEnqueued'> | undefined {
      const request = requests.getStore();
      if (!request?.event || request.event !== event || request.signal.aborted) return;
      const authorized = request.targets.get(target.id);
      request.targets.delete(target.id);
      if (!authorized || authorized.projectId !== target.projectId || authorized.expectedRevision !== target.expectedRevision
        || (target.notice !== undefined && typeof target.notice !== 'string')
        || authorized.notice?.trim() !== target.notice?.trim()
        || (authorized.stopActiveRun ?? false) !== (target.stopActiveRun ?? false)) return;
      return { onNoticeEnqueued: request.onNoticeEnqueued };
    },
  };
}
