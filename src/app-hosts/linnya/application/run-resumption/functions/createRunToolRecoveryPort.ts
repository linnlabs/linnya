import type { graph } from '@linnlabs/linnkit/runtime-kernel';
import type { UnsettledToolRetryPolicy } from '../definitions/toolResultReceipts';

export function createRunToolRecoveryPort(
  receipts: {
    read(toolCallId: string, toolName: string): { result: string | null; atomic_owner: number } | undefined;
  } | undefined,
  decideRetry: UnsettledToolRetryPolicy
): graph.ToolRecoveryPort {
  return {
    async reconcile(call) {
      const receipt = receipts?.read(call.id, call.function.name);
      if (receipt?.result !== null && receipt?.result !== undefined) {
        return {
          kind: 'settled',
          result: { success: true, result: receipt.result, durationMs: 0 },
        };
      }
      // 同事务 owner 的空凭据证明 mutation 未提交；外部动作没有这项承诺。
      if (receipt?.atomic_owner === 1) return { kind: 'retry' };
      return decideRetry(call.function.name);
    },
  };
}
