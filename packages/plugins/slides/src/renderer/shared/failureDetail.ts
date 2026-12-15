import { SlidesIpcError } from '@plugin/slides/shared/ipc';

/**
 * 失败原文，只给“错误日志”和诊断日志用。原文来自后台或浏览器，语言不随界面切换，
 * 界面上的说明必须另按失败原因在显示层生成，不能直接显示这段文字。
 * IPC 失败额外带上 Host 的 failureKind，便于区分后台明确返回与通道投递未知。
 */
export function readFailureDetail(error: unknown): string {
  if (error instanceof SlidesIpcError) {
    return `${error.name} (${error.failureKind}): ${error.message}`;
  }
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
