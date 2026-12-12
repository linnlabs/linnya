import type {
  CustomCapabilityApiFormat,
  CustomCapabilityModelRequest,
  CustomCapabilityTestResult,
  CustomApiModelRegistrationResponse,
} from '@app/schemas/custom-api-onboarding';

export interface CustomCapabilityDraft {
  providerName: string;
  baseUrl: string;
  credentialSecret: string;
  apiFormat: CustomCapabilityApiFormat;
  modelId: string;
  displayName: string;
  ocrMode: 'document_upload' | 'page_image';
  imageSizes: string;
}

/** 提交前校验可能失败、并显示在对应输入框下方的字段。 */
export type CustomCapabilityValidatedField =
  | 'providerName'
  | 'baseUrl'
  | 'credentialSecret'
  | 'modelId'
  | 'imageSizes';

export interface CustomCapabilityRegistrationState {
  form: CustomCapabilityDraft;
  busy: 'test' | 'save' | null;
  /** 字段级校验错误，贴在对应输入框下方；改动该字段后清除。 */
  fieldErrors: Partial<Record<keyof CustomCapabilityDraft, string>>;
  /** 与具体字段无关的失败（网络、服务端、取消），显示在操作按钮附近。 */
  error: string;
  feedback: string;
  saved: boolean;
}

export interface CustomCapabilityRegistrationGateway {
  test(
    request: CustomCapabilityModelRequest,
    signal: AbortSignal
  ): Promise<CustomCapabilityTestResult>;
  register(
    request: CustomCapabilityModelRequest,
    signal: AbortSignal
  ): Promise<CustomApiModelRegistrationResponse>;
}

/** 文案由 UI 的本地化入口提供，流程不依赖 Settings domain 的实现。 */
export interface CustomCapabilityRegistrationMessages {
  readonly fieldErrors: Readonly<Record<CustomCapabilityValidatedField, string>>;
  readonly invalidConfiguration: string;
  readonly testCancelled: string;
  readonly testCancelledKept: string;
  readonly callFailed: string;
  readonly added: string;
  readonly savedSyncFailed: string;
}
