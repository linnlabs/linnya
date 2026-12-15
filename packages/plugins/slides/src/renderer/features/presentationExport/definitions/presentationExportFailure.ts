/**
 * 导出失败的原因。
 * - save_blocked：离开前的保存屏障拒绝（输入法文字未确认、文字草稿未保存等）。它的说明本来就是写给用户、
 *   按当前界面语言生成的（Host 切换文稿时也直接显示），照原样显示，用户据此处理后重试。
 * - unexpected：选择保存位置、生成或写入文件时的其他失败。界面只给一句简短说明，
 *   原文语言不随界面切换，放进可复制的错误日志。
 */
export type PresentationExportFailure =
  | { readonly reason: 'save_blocked'; readonly explanation: string }
  | { readonly reason: 'unexpected'; readonly detail: string };
