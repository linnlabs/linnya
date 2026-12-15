import type { MessageParams } from '@app/localization';
import type { SlidesBackendFailureMessageKey } from '@plugin/slides/shared/ipc';

/**
 * 导出失败的原因。
 * - save_blocked：离开前的保存屏障拒绝（输入法文字未确认、文字草稿未保存等）。它的说明本来就是写给用户、
 *   按当前界面语言生成的（Host 切换文稿时也直接显示），照原样显示，用户据此处理后重试。
 * - backend_message：后台在用户可动手解决的失败里给出了稳定文案键；界面按当前语言翻译，原文仍进错误日志。
 * - unexpected：选择保存位置、生成或写入文件时的其他失败。界面只给一句简短说明，
 *   原文语言不随界面切换，放进可复制的错误日志。
 */
export type PresentationExportFailure =
  | { readonly reason: 'save_blocked'; readonly explanation: string }
  | {
      readonly reason: 'backend_message';
      readonly messageKey: SlidesBackendFailureMessageKey;
      readonly messageParams?: MessageParams;
      readonly detail: string;
    }
  | { readonly reason: 'unexpected'; readonly detail: string };
