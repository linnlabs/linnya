import type { DiagnosticLogEnvelope } from '../../../../../../shared/logging';
import type { AppServerRpcPeer } from '../../../../app-server-rpc';
import { APP_SERVER_DIAGNOSTIC_LOG_WRITE_RPC_METHOD } from '../definitions/appServerDiagnosticLogRpc';
import { encodeAppServerDiagnosticLogPayload } from '../functions/appServerDiagnosticLogRpcCodec';

const DIAGNOSTIC_LOG_RPC_TIMEOUT_MS = 2_000;

/**
 * Logger API 是同步的，因此这里只投递异步 RPC。RPC 自身有 pending 上限；日志拥塞时允许丢日志，
 * 绝不能反向阻塞 Backend 业务或 Electron Main 交互。
 */
export function createAppServerDiagnosticLogForwarder(
  rpc: Pick<AppServerRpcPeer, 'request'>,
  onFailure?: (error: Error) => void,
) {
  let failureReported = false;
  let shutdownReason: Error | null = null;
  return {
    forward(envelope: DiagnosticLogEnvelope): void {
      if (shutdownReason) return;
      void rpc.request(
        APP_SERVER_DIAGNOSTIC_LOG_WRITE_RPC_METHOD,
        encodeAppServerDiagnosticLogPayload(envelope),
        { timeoutMs: DIAGNOSTIC_LOG_RPC_TIMEOUT_MS },
      ).catch((error: unknown) => {
        // 只识别本次正常关闭主动结束的回执，已发生的传输错误仍按原原因报告。
        if (failureReported || !onFailure || (shutdownReason && error === shutdownReason)) return;
        failureReported = true;
        onFailure(error instanceof Error ? error : new Error(String(error)));
      });
    },
    stopForShutdown(reason: Error): void {
      shutdownReason = reason;
    },
  };
}
