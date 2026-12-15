/**
 * 失败原文，只给“错误日志”和诊断日志用。原文来自后台或浏览器，语言不随界面切换，
 * 界面上的说明必须另按失败原因在显示层生成，不能直接显示这段文字。
 */
export function readFailureDetail(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
