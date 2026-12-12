import type { CustomApiFormat, CustomApiModelItem } from '@app/schemas';

export interface CustomApiRegistrationDraft {
  providerName: string;
  baseUrl: string;
  credentialSecret: string;
  customApiFormat: CustomApiFormat;
}

export interface CustomApiRegistrationSelection {
  readonly item: CustomApiModelItem & { readonly display_name: string };
  readonly enabled: boolean;
}

export interface CustomApiRegistrationSessionState {
  form: CustomApiRegistrationDraft;
  models: CustomApiRegistrationSelection[];
  userEditedProviderName: boolean;
  isDiscovering: boolean;
  /** API 地址不合法：字段级错误，显示在地址输入框下方；改动地址或其他连接参数后清除。 */
  baseUrlError: string | null;
  /** 与具体字段无关的发现结果（没有模型、网络或服务端失败），显示在“获取可用模型”按钮附近。 */
  discoveryFeedback: { kind: 'info' | 'error'; message: string } | null;
  status: { isSubmitting: boolean; success: boolean; error: string | null };
}

/** 文案由 UI 的本地化入口提供，流程不依赖 Settings domain 的实现。 */
export interface CustomApiRegistrationMessages {
  readonly invalidUrl: string;
  readonly discoveryEmpty: string;
  readonly discoveryFailed: string;
  readonly invalidConfiguration: string;
  readonly registrationFailed: string;
  readonly synchronizationFailed: string;
}
