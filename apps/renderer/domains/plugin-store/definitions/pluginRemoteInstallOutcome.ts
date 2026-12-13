import type { PluginRuntimeUserError } from '@/app/plugins/definitions/pluginRuntimeErrors';

/** 安装结束后的结果提示：取消与失败分开，便于详情页给出不同说明；下一次安装开始时清除。 */
export type RemoteInstallOutcome =
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly error: PluginRuntimeUserError };
