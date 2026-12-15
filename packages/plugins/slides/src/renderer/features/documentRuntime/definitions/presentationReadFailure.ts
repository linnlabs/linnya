import type { MessageParams } from '@app/localization';
import type { SlidesBackendFailureMessageKey } from '@plugin/slides/shared/ipc';

/**
 * 打开文稿失败的原因。
 * - view_version_mismatch：前端与后台视图合同版本不一致，需重启开发实例。
 * - backend_message：后台在用户可动手解决的失败里提供了稳定文案键。
 * - unexpected：其他失败，界面给一句简短说明，原文放进可复制的错误日志。
 */
export type PresentationReadFailure =
  | {
      readonly reason: 'view_version_mismatch';
      /** 原文，不随界面语言变化，只进错误日志。 */
      readonly detail: string;
    }
  | {
      readonly reason: 'backend_message';
      readonly messageKey: SlidesBackendFailureMessageKey;
      readonly messageParams?: MessageParams;
      /** 原文，不随界面语言变化，只进错误日志。 */
      readonly detail: string;
    }
  | {
      readonly reason: 'unexpected';
      /** 原文，不随界面语言变化，只进错误日志。 */
      readonly detail: string;
    };
